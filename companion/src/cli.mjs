#!/usr/bin/env node
/**
 * The companion's command line.
 *
 *   pair <code> --api <dashboard address> [--label <text>] [--chrome-path <file>]   exchange the one-time code from the dashboard for a device token and save it
 *   account                                                                          open the dedicated Chrome profile for manual LinkedIn sign-in
 *   run                                                                              work through the queue (the claim loop)
 *   rehearse                                                                         look at the next task and click nothing that connects or sends; reports REHEARSED
 *   status                                                                           show whether this computer is paired and what the dashboard says
 *   unpair                                                                           forget the settings file (the token)
 *
 * Test-only flags: `--insecure-localhost` (allow plain http to 127.0.0.1 or localhost for the dashboard address) and `--allow-origin http://127.0.0.1:<port>` (open the profile paths on a local
 * stand-in page instead of LinkedIn). Neither is ever needed, or useful, for real work.
 *
 * Nothing printed here holds the token, a profile link, a name or a message text. The settings file and the browser profile folder (see settings.mjs) are the only things written outside `companion/`.
 */
import { realpathSync } from "node:fs";
import { hostname as osHostname, homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { ApiProblem, CompanionApi, validateApiUrl } from "./api.mjs";
import { BrowserLibraryMissingError, BrowserStartError, loadPlaywright, openPlaywrightBrowser } from "./browser-playwright.mjs";
import { LINKEDIN_ORIGIN, parseAllowOrigin } from "./linkedin-urls.mjs";
import { makeLogger } from "./log.mjs";
import { EXIT, runLoop } from "./loop.mjs";
import { HEARTBEAT_STATE_TEXT, NOT_PAIRED_TEXT, UNAUTHORIZED_TEXT } from "./messages.mjs";
import { DEVICE_LABEL_MAX, PAIRING_CODE_RE } from "./protocol.mjs";
import { SettingsError, acquireRunLock, deleteSettings, ensurePrivateDir, fileSentLog, loadSettings, restrictToCurrentUser, saveSettings, settingsPaths } from "./settings.mjs";

/** The dashboard address to use when `--api` is not given. There is none yet: it is set when the product has a fixed address. */
export const DEFAULT_API_URL = null;

const OPTIONS = {
  api: { type: "string" },
  label: { type: "string" },
  "chrome-path": { type: "string" },
  "insecure-localhost": { type: "boolean" },
  "allow-origin": { type: "string" },
  help: { type: "boolean" },
};

export const USAGE = [
  "Usage: node companion/src/cli.mjs <command>      (from the main project folder; inside companion/ use: node src/cli.mjs <command>)",
  "",
  "  pair <code> --api <dashboard address>   pair this computer with the dashboard (the code comes from Connections)",
  "  rehearse                                look at the next task and click nothing that connects or sends",
  "  run                                     work through the queue",
  "  account                                 open Chrome to sign in or switch LinkedIn accounts yourself",
  "  status                                  show whether this computer is paired",
  "  unpair                                  forget the pairing on this computer",
  "",
  "Read README.md first.",
].join("\n");

const defaultSleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
const defaultPause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** With no terminal to press Enter in, the browser window stays open this long (milliseconds), then the program closes it. It never closes it at once: a person may be working in it. */
export const NO_TERMINAL_WAIT_MS = 10 * 60_000;

/**
 * Waits for the person to press Enter (or for the program to be stopped). Without a terminal there is nobody to press Enter, so the window is kept for a fixed time instead of being closed at
 * once.
 * @param {AbortSignal} signal
 * @param {(line: string) => void} say
 * @param {{ isTTY?: boolean, input?: NodeJS.ReadableStream, sleep?: (ms: number, signal: AbortSignal) => Promise<void> }} [options]
 */
export function waitForPersonDefault(signal, say, { isTTY = process.stdin.isTTY === true, input = process.stdin, sleep = defaultSleep } = {}) {
  if (signal.aborted) return Promise.resolve();
  if (!isTTY) {
    say(`No terminal is attached, so the program cannot wait for you to press Enter. The browser window stays open for ${NO_TERMINAL_WAIT_MS / 60_000} minutes. Stop the program (Ctrl+C) to close it sooner.`);
    return sleep(NO_TERMINAL_WAIT_MS, signal);
  }
  return new Promise((resolve) => {
    say("Press Enter here when you are done.");
    const rl = createInterface({ input });
    const finish = () => {
      rl.close();
      resolve();
    };
    rl.once("line", finish);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** The signals that ask the program to stop: Ctrl+C, a termination request, and the closing of the terminal window. */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

const defaultLabel = (host) => `Companion on ${host}`.replace(/[^\x20-\x7e]/g, "").trim().slice(0, DEVICE_LABEL_MAX) || "Companion";

/**
 * @typedef {Object} CliDeps  every field is optional; the tests replace them
 * @property {string} [home]           the person's home folder
 * @property {{ write(s: string): unknown }} [stdout]
 * @property {typeof fetch} [fetch]
 * @property {() => string} [hostname]
 * @property {(path: string, isDir: boolean) => Promise<boolean>} [restrict]
 * @property {(options: { profileDir: string, chromePath: string | null }) => Promise<{ open(url: string): Promise<void>, close(): Promise<void>, closed(): Promise<void> }>} [openAccountBrowser]
 * @property {() => Promise<import("./browser-port.mjs").BrowserPort>} [openBrowser]
 * @property {AbortSignal} [signal]
 * @property {(ms: number, signal: AbortSignal) => Promise<void>} [sleep]
 * @property {(ms: number) => Promise<void>} [pause]
 * @property {() => Promise<void>} [waitForPerson]
 * @property {() => Promise<void>} [checkBrowser]   replaces the start-and-close check of the real browser (the tests)
 * @property {{ has(taskId: string): Promise<boolean>, add(taskId: string): Promise<void> }} [sentLog]
 * @property {(pid: number) => boolean} [isAlive]   replaces the test for "is that program still running" of the lock file
 * @property {(code: number) => void} [exit]        replaces process.exit for the second stop signal
 * @property {() => number} [monotonic]
 * @property {() => Date} [now]
 * @property {number} [heartbeatEveryMs]
 * @property {number[]} [reportBackoffMs]
 */

/**
 * @param {string[]} argv the arguments after the script name
 * @param {CliDeps} [deps]
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, deps = {}) {
  const out = deps.stdout ?? process.stdout;
  const say = (line) => {
    out.write(`${line}\n`);
  };
  const home = deps.home ?? homedir();

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch {
    say("That option is not known, or it is missing its value.");
    say(USAGE);
    return EXIT.ERROR;
  }
  const { positionals, values } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || command === "help") {
    say(USAGE);
    return command === undefined && !values.help ? EXIT.ERROR : EXIT.OK;
  }

  try {
    switch (command) {
      case "pair":
        return await pair({ say, home, deps }, rest, values);
      case "run":
        return await work({ say, home, deps }, values, false);
      case "rehearse":
        return await work({ say, home, deps }, values, true);
      case "account":
        if (rest.length > 0 || Object.keys(values).length > 0) {
          say("Run account without options.");
          return EXIT.ERROR;
        }
        return await account({ say, home, deps });
      case "status":
        return await status({ say, home, deps }, values);
      case "unpair":
        return await unpair({ say, home });
      default:
        say(`"${command.slice(0, 20).replace(/[^\x20-\x7e]/g, "?")}" is not a command.`);
        say(USAGE);
        return EXIT.ERROR;
    }
  } catch (error) {
    // The text of an unexpected error can hold addresses, so it is never printed.
    say(error instanceof SettingsError ? error.message : "An unexpected error stopped the program.");
    return EXIT.ERROR;
  }
}

async function pair({ say, home, deps }, args, values) {
  const code = (args[0] ?? "").trim().toUpperCase();
  if (!PAIRING_CODE_RE.test(code)) {
    say("Give the pairing code from the dashboard: 8 letters and digits, like  pair ABCD2345 --api https://...");
    return EXIT.ERROR;
  }
  const existing = await loadSettings(home).catch(() => "damaged");
  if (existing !== null) {
    say("This computer is already paired (or its settings file is damaged). Run the unpair command first, then pair again.");
    return EXIT.ERROR;
  }
  const apiUrl = values.api ?? DEFAULT_API_URL;
  if (apiUrl === null || apiUrl === undefined) {
    say("Say where the dashboard is: pair <code> --api https://dashboard.example.com");
    return EXIT.ERROR;
  }
  const checked = validateApiUrl(apiUrl, { insecureLocalhost: values["insecure-localhost"] === true });
  if (!checked.ok) {
    say(checked.message);
    return EXIT.ERROR;
  }
  const label = (values.label ?? defaultLabel((deps.hostname ?? osHostname)())).trim().slice(0, DEVICE_LABEL_MAX);
  if (label === "") {
    say("The device label cannot be empty.");
    return EXIT.ERROR;
  }
  const chromePath = values["chrome-path"];
  if (chromePath !== undefined && (chromePath.trim() === "" || chromePath.length > 500)) {
    say("The Chrome path is not valid.");
    return EXIT.ERROR;
  }

  const api = new CompanionApi({ baseUrl: checked.origin, fetchImpl: deps.fetch });
  say(`Sending the pairing code to the dashboard at ${new URL(checked.origin).host} (${new URL(checked.origin).protocol === "https:" ? "https" : "plain http, this computer only"}). If that is not the dashboard you meant, stop now with Ctrl+C.`);
  let paired;
  try {
    paired = await api.pair(code, label);
  } catch (error) {
    if (error instanceof ApiProblem && error.kind === "REFUSED") say("That pairing code is not valid or has expired. Ask an Admin for a new one.");
    else say(error instanceof ApiProblem ? `${error.message} Check the dashboard address and try again.` : "Pairing failed.");
    return EXIT.ERROR;
  }
  const { restricted } = await saveSettings(
    { version: 1, api_url: checked.origin, device_id: paired.device_id, token: paired.token, label, paired_at: (deps.now ?? (() => new Date()))().toISOString(), ...(chromePath !== undefined ? { chrome_path: chromePath.trim() } : {}) },
    home,
    deps.restrict ?? restrictToCurrentUser,
  );
  say(`Paired. This computer is now "${label}" in the dashboard.`);
  if (!restricted) say(`Note: the program could not restrict who can read its settings file. Protect the folder ${settingsPaths(home).dir} yourself.`);
  say("Next: run  rehearse  to look at the next task without clicking anything that connects or sends.");
  return EXIT.OK;
}

async function work({ say, home, deps }, values, rehearse) {
  const settings = await loadSettings(home);
  if (settings === null) {
    say(NOT_PAIRED_TEXT);
    return EXIT.ERROR;
  }
  const checked = validateApiUrl(settings.api_url, { insecureLocalhost: values["insecure-localhost"] === true });
  if (!checked.ok) {
    say(checked.message);
    return EXIT.ERROR;
  }
  let allowOrigin = null;
  if (values["allow-origin"] !== undefined) {
    allowOrigin = parseAllowOrigin(values["allow-origin"]);
    if (allowOrigin === null) {
      say("--allow-origin takes an address like http://127.0.0.1:4010 on this computer. Nothing else is accepted.");
      return EXIT.ERROR;
    }
  }

  // One program at a time may use the browser profile (a second Chrome on the same profile would fail, and two programs would work the queue twice).
  const lock = await acquireRunLock(home, { isAlive: deps.isAlive });
  if (!lock.acquired) {
    say("Another companion program is already running on this computer and is using the browser profile. Stop it first (Ctrl+C in its window), then start this one again.");
    return EXIT.ERROR;
  }

  const controller = new AbortController();
  const signal = deps.signal ?? controller.signal;
  let interrupts = 0;
  const onInterrupt = () => {
    interrupts += 1;
    if (interrupts === 1) {
      say("Stopping after the current step. Press Ctrl+C again to stop at once.");
      controller.abort();
    } else {
      (deps.exit ?? process.exit)(130);
    }
  };
  if (deps.signal === undefined) for (const name of STOP_SIGNALS) process.on(name, onInterrupt);

  try {
    const { profileDir } = settingsPaths(home);
    const profileRestricted = await ensurePrivateDir(profileDir, deps.restrict ?? restrictToCurrentUser);
    if (!profileRestricted) say(`Note: the program could not restrict who can read the browser profile folder ${profileDir}. It holds the LinkedIn login: protect that folder yourself.`);
    const log = makeLogger(say, deps.now);
    const chromePath = settings.chrome_path ?? null;
    return await runLoop({
      api: new CompanionApi({ baseUrl: checked.origin, token: settings.token, fetchImpl: deps.fetch }),
      openBrowser: deps.openBrowser ?? (() => openPlaywrightBrowser({ profileDir, chromePath, allowOrigin })),
      // The browser check: Chrome is started once and closed again before anything is claimed, so a missing Chrome or a locked profile is found while no task is held.
      checkBrowser:
        deps.openBrowser !== undefined
          ? deps.checkBrowser
          : (deps.checkBrowser ??
            (async () => {
              await loadPlaywright();
              const port = await openPlaywrightBrowser({ profileDir, chromePath, allowOrigin });
              await port.close();
            })),
      sentLog: deps.sentLog ?? fileSentLog(home),
      contactVerification: true,
      rehearse,
      allowOrigin,
      log,
      say,
      sleep: deps.sleep ?? defaultSleep,
      pause: deps.pause ?? defaultPause,
      signal,
      waitForPerson: deps.waitForPerson ?? (() => waitForPersonDefault(signal, say)),
      monotonic: deps.monotonic,
      heartbeatEveryMs: deps.heartbeatEveryMs,
      reportBackoffMs: deps.reportBackoffMs,
    });
  } finally {
    if (deps.signal === undefined) for (const name of STOP_SIGNALS) process.off(name, onInterrupt);
    await lock.release();
  }
}

/** Opens the dedicated profile for the person. This command never contacts the dashboard or claims a task. */
async function account({ say, home, deps }) {
  const lock = await acquireRunLock(home, { isAlive: deps.isAlive });
  if (!lock.acquired) {
    say("The companion is using this Chrome profile. Stop it from its terminal before switching accounts.");
    return EXIT.ERROR;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (deps.signal?.aborted) stop();
  deps.signal?.addEventListener("abort", stop, { once: true });
  if (!deps.signal) for (const name of STOP_SIGNALS) process.on(name, stop);
  let browser;
  try {
    if (controller.signal.aborted) return EXIT.OK;
    const settings = await loadSettings(home);
    const { profileDir } = settingsPaths(home);
    if (!await ensurePrivateDir(profileDir, deps.restrict ?? restrictToCurrentUser)) {
      say("The program could not secure the Chrome profile folder for your user account.");
      return EXIT.ERROR;
    }
    const open = deps.openAccountBrowser ?? openPlaywrightBrowser;
    browser = await open({ profileDir, chromePath: settings?.chrome_path ?? null });
    const closed = browser.closed();
    if (controller.signal.aborted) return EXIT.OK;
    await browser.open(`${LINKEDIN_ORIGIN}/`);
    say("In the Chrome window, sign out of LinkedIn if needed and sign in to the account you want to use. Close Chrome when you finish.");
    await Promise.race([closed, deps.waitForPerson?.() ?? waitForPersonDefault(controller.signal, say)]);
    return EXIT.OK;
  } catch (error) {
    say(error instanceof SettingsError || error instanceof BrowserLibraryMissingError || error instanceof BrowserStartError
      ? error.message : "The LinkedIn account window could not be opened.");
    return EXIT.ERROR;
  } finally {
    controller.abort();
    deps.signal?.removeEventListener("abort", stop);
    if (!deps.signal) for (const name of STOP_SIGNALS) process.off(name, stop);
    try {
      await browser?.close();
    } finally {
      await lock.release();
    }
  }
}

async function status({ say, home, deps }, values) {
  const settings = await loadSettings(home);
  if (settings === null) {
    say("Not paired.");
    say(NOT_PAIRED_TEXT);
    return EXIT.OK;
  }
  const paths = settingsPaths(home);
  say("Paired: yes");
  say(`Dashboard: ${settings.api_url}`);
  say(`Device name in the dashboard: ${settings.label}`);
  say(`Paired at: ${settings.paired_at}`);
  say(`Chrome: ${settings.chrome_path ? "the program named in the settings" : "the Chrome that is installed on this computer"}`);
  say(`Browser profile folder: ${paths.profileDir}`);
  const checked = validateApiUrl(settings.api_url, { insecureLocalhost: values["insecure-localhost"] === true });
  if (!checked.ok) {
    say(checked.message);
    return EXIT.ERROR;
  }
  try {
    const hb = await new CompanionApi({ baseUrl: checked.origin, token: settings.token, fetchImpl: deps.fetch }).heartbeat();
    say(HEARTBEAT_STATE_TEXT[hb.state]);
    return EXIT.OK;
  } catch (error) {
    say(error instanceof ApiProblem && error.kind === "UNAUTHORIZED" ? UNAUTHORIZED_TEXT : error instanceof ApiProblem ? error.message : "The dashboard could not be asked.");
    return error instanceof ApiProblem && error.kind === "UNAUTHORIZED" ? EXIT.UNAUTHORIZED : EXIT.ERROR;
  }
}

async function unpair({ say, home }) {
  const existed = await deleteSettings(home);
  say(existed ? "Unpaired: the settings file (with the device token) was deleted from this computer." : "This computer was not paired.");
  say("Two things the program does not do for you: ask an Admin to remove this device in the dashboard (Settings, LinkedIn companion), and, if you want the LinkedIn login gone from this computer too, delete the browser profile folder:");
  say(settingsPaths(home).profileDir);
  return EXIT.OK;
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
