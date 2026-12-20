/**
 * The command line: pair (stores the settings, never prints the token, refuses an address that is not https unless --insecure-localhost on this computer), unpair, status, run and rehearse.
 * Every test uses a throw-away home folder; the person's real home folder is never touched.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeLinkedIn } from "../src/browser-fake.mjs";
import { DEFAULT_API_URL, NO_TERMINAL_WAIT_MS, USAGE, main, waitForPersonDefault } from "../src/cli.mjs";
import { SettingsError, describeSettingsAccess, loadSettings, saveSettings, settingsPaths } from "../src/settings.mjs";
import { claimedMessage, claimedTask, startFakeApi, type FakeApi } from "./support/fake-api";
import { PROFILE, TEXT, sha256 } from "./support/kit";
import { LINKEDIN_ORIGIN } from "./mock-linkedin/fixtures.mjs";

let api: FakeApi;
let home: string;
beforeEach(async () => {
  api = await startFakeApi();
  home = await mkdtemp(join(tmpdir(), "stoolgtm-cli-test-"));
});
afterEach(async () => {
  await api.close();
  await rm(home, { recursive: true, force: true });
});

const CODE = "ABCD2345";

async function cli(args: string[], extra: Record<string, unknown> = {}) {
  const lines: string[] = [];
  const exit = await main(args, { home, stdout: { write: (s: string) => lines.push(s) }, ...extra });
  return { exit, out: lines.join(""), lines };
}
const pairArgs = (o: string[] = []) => ["pair", CODE, "--api", api.origin, "--insecure-localhost", ...o];

describe("account", () => {
  it("opens only the dedicated profile for manual sign-in and makes no dashboard calls", async () => {
    let closed = false;
    const opened: string[] = [];
    const result = await cli(["account"], {
      restrict: async () => true,
      openAccountBrowser: async ({ profileDir }: { profileDir: string }) => {
        expect(profileDir).toBe(settingsPaths(home).profileDir);
        expect(existsSync(settingsPaths(home).lockFile)).toBe(true);
        return {
          open: async (url: string) => { opened.push(url); },
          closed: () => Promise.resolve(),
          close: async () => { closed = true; },
        };
      },
      waitForPerson: () => new Promise(() => {}),
    });
    expect(result.exit).toBe(0);
    expect(opened).toEqual([`${LINKEDIN_ORIGIN}/`]);
    expect(closed).toBe(true);
    expect(result.out).toContain("sign in to the account you want to use");
    expect(api.received).toHaveLength(0);
    expect(existsSync(settingsPaths(home).lockFile)).toBe(false);
    expect(existsSync(settingsPaths(home).file)).toBe(false);
  });

  it("refuses to open Chrome when another companion holds the profile lock", async () => {
    const paths = settingsPaths(home);
    mkdirSync(paths.dir, { recursive: true });
    const otherPid = process.pid + 1;
    writeFileSync(paths.lockFile, `${otherPid}
`);
    const result = await cli(["account"], {
      isAlive: (pid: number) => pid === otherPid,
      openAccountBrowser: async () => { throw new Error("Chrome must not open"); },
    });
    expect(result.exit).toBe(1);
    expect(result.out).toContain("The companion is using this Chrome profile");
    expect(await readFile(paths.lockFile, "utf8")).toBe(`${otherPid}
`);
    expect(api.received).toHaveLength(0);
  });
});

describe("pair", () => {
  it("exchanges the code, saves the settings and never prints the token", async () => {
    api.codes.add(CODE);
    const r = await cli(pairArgs(["--label", "Test laptop"]));
    expect(r.exit).toBe(0);
    expect(r.out).toContain('Paired. This computer is now "Test laptop" in the dashboard.');
    expect(r.out).not.toContain(api.token);
    expect(api.received.map((x) => [x.route, x.hadAuthorizationHeader])).toEqual([["pair", false]]);
    const saved = await loadSettings(home);
    expect(saved).toMatchObject({ version: 1, api_url: api.origin, device_id: api.deviceId, token: api.token, label: "Test laptop" });
    expect(Date.parse(saved!.paired_at)).not.toBeNaN();
    expect(saved).not.toHaveProperty("chrome_path");
  });

  it("writes the file only inside the settings folder of the home folder", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const { dir, file } = settingsPaths(home);
    expect(existsSync(file)).toBe(true);
    expect(file.startsWith(join(home, ".stoolgtm-companion"))).toBe(true);
    expect(dir).toBe(join(home, ".stoolgtm-companion"));
  });

  it("accepts the code in lower case and with spaces around it", async () => {
    api.codes.add(CODE);
    expect((await cli(["pair", `  ${CODE.toLowerCase()} `, "--api", api.origin, "--insecure-localhost"])).exit).toBe(0);
  });

  it("uses a plain default label from the computer's name, cut to the contract's limit", async () => {
    api.codes.add(CODE);
    await cli(pairArgs(), { hostname: () => "Maria-Laptop" });
    expect((await loadSettings(home))?.label).toBe("Companion on Maria-Laptop");
    await rm(settingsPaths(home).file);
    api.codes.add(CODE);
    await cli(pairArgs(), { hostname: () => "x".repeat(200) });
    expect((await loadSettings(home))!.label.length).toBe(60);
  });

  it("keeps an optional Chrome path in the settings", async () => {
    api.codes.add(CODE);
    await cli(pairArgs(["--chrome-path", "C:\\Chrome\\chrome.exe"]));
    expect((await loadSettings(home))?.chrome_path).toBe("C:\\Chrome\\chrome.exe");
  });

  it("refuses an address that is not https, before any request is made", async () => {
    const r = await cli(["pair", CODE, "--api", "http://dashboard.example.com"]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("must start with https://");
    expect(api.received).toHaveLength(0);
    expect(existsSync(settingsPaths(home).file)).toBe(false);
  });

  it("refuses plain http even to this computer unless --insecure-localhost is given", async () => {
    const r = await cli(["pair", CODE, "--api", api.origin]);
    expect(r.exit).toBe(1);
    expect(api.received).toHaveLength(0);
  });

  it("--insecure-localhost never allows another host", async () => {
    const r = await cli(["pair", CODE, "--api", "http://192.168.0.5:3000", "--insecure-localhost"]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("only allowed for this computer itself");
  });

  it("refuses an address with a path or a user name", async () => {
    expect((await cli(["pair", CODE, "--api", "https://dashboard.example.com/app"])).exit).toBe(1);
    expect((await cli(["pair", CODE, "--api", "https://user:pw@dashboard.example.com"])).exit).toBe(1);
  });

  it("needs --api while the product has no fixed address", async () => {
    expect(DEFAULT_API_URL).toBeNull();
    const r = await cli(["pair", CODE]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("Say where the dashboard is");
  });

  it.each(["", "ABC", "ABCD234", "ABCD23456", "ABCD234O", "ABCD234I", "ABCD234-", "ABCD234 5"])("refuses the code %j before any request is made", async (code) => {
    const r = await cli(["pair", code, "--api", api.origin, "--insecure-localhost"]);
    expect(r.exit).toBe(1);
    expect(api.received).toHaveLength(0);
  });

  it("a code the dashboard refuses gives one plain sentence and saves nothing", async () => {
    const r = await cli(pairArgs());
    expect(r.exit).toBe(1);
    expect(r.out).toContain("That pairing code is not valid or has expired. Ask an Admin for a new one.");
    expect(existsSync(settingsPaths(home).file)).toBe(false);
  });

  it("a dashboard that cannot be reached gives a plain sentence and never the token or the code", async () => {
    const r = await cli(["pair", CODE, "--api", "http://127.0.0.1:1", "--insecure-localhost"]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("could not be reached");
    expect(r.out).not.toContain(CODE);
  });

  it("does not pair twice: the person unpairs first", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.codes.add("WXYZ2345");
    const r = await cli(["pair", "WXYZ2345", "--api", api.origin, "--insecure-localhost"]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("already paired");
    expect(api.received.filter((x) => x.route === "pair")).toHaveLength(1);
  });
});

describe("the settings file", () => {
  it("is private to the current user (mode 600 and 700, or on Windows only the current user in the access list)", async () => {
    api.codes.add(CODE);
    const r = await cli(pairArgs());
    expect(r.out).not.toContain("could not restrict");
    const { dir, file } = settingsPaths(home);
    const onFile = await describeSettingsAccess(file);
    const onDir = await describeSettingsAccess(dir);
    if (onFile.kind === "windows" && onDir.kind === "windows") {
      for (const access of [onFile, onDir]) {
        // exactly one account is listed, it is the current one, and nothing is inherited from the folder above (the list is never empty)
        expect(access.principals).toHaveLength(1);
        expect(access.principals[0].toLowerCase()).toContain(userInfo().username.toLowerCase());
        expect(access.inherited).toBe(false);
      }
    } else {
      expect(onFile).toEqual({ kind: "posix", mode: 0o600 });
      expect(onDir).toEqual({ kind: "posix", mode: 0o700 });
    }
  });

  it("says so when the operating system did not let the program restrict it", async () => {
    api.codes.add(CODE);
    const r = await cli(pairArgs(), { restrict: async () => false });
    expect(r.exit).toBe(0);
    expect(r.out).toContain("could not restrict who can read its settings file");
  });

  it("is refused when it is damaged, without printing what is in it", async () => {
    mkdirSync(settingsPaths(home).dir, { recursive: true });
    writeFileSync(settingsPaths(home).file, '{"token":"stc_secretsecret"');
    await expect(loadSettings(home)).rejects.toBeInstanceOf(SettingsError);
    const r = await cli(["status"]);
    expect(r.out).toContain("damaged");
    expect(r.out).not.toContain("secretsecret");
  });

  it("refuses to be saved with a token that is not a device token", async () => {
    await expect(saveSettings({ version: 1, api_url: "https://x.example", device_id: "d", token: "stc_short", label: "x", paired_at: new Date().toISOString() }, home)).rejects.toBeInstanceOf(SettingsError);
  });
});

describe("unpair", () => {
  it("forgets the settings file and leaves the browser profile folder alone", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const { profileDir, file } = settingsPaths(home);
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(join(profileDir, "keep.txt"), "the LinkedIn login lives here");
    const r = await cli(["unpair"]);
    expect(r.exit).toBe(0);
    expect(r.out).toContain("the settings file (with the device token) was deleted");
    expect(r.out).toContain(profileDir);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(profileDir, "keep.txt"))).toBe(true);
    expect(await loadSettings(home)).toBeNull();
  });

  it("says so when there was nothing to forget, and allows pairing again afterwards", async () => {
    expect((await cli(["unpair"])).out).toContain("was not paired");
    api.codes.add(CODE);
    await cli(pairArgs());
    await cli(["unpair"]);
    api.codes.add("WXYZ2345");
    expect((await cli(["pair", "WXYZ2345", "--api", api.origin, "--insecure-localhost"])).exit).toBe(0);
  });
});

describe("status", () => {
  it("says it is not paired", async () => {
    const r = await cli(["status"]);
    expect(r.exit).toBe(0);
    expect(r.out).toContain("Not paired.");
  });

  it("shows the pairing and what the dashboard says, never the token", async () => {
    api.codes.add(CODE);
    await cli(pairArgs(["--label", "Test laptop"]));
    api.state = "PAUSED";
    const r = await cli(["status", "--insecure-localhost"]);
    expect(r.exit).toBe(0);
    expect(r.out).toContain("Paired: yes");
    expect(r.out).toContain(`Dashboard: ${api.origin}`);
    expect(r.out).toContain("Test laptop");
    expect(r.out).toContain("The dashboard says sending is paused.");
    expect(r.out).not.toContain(api.token);
  });

  it("says plainly when the dashboard no longer accepts this computer", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.revoked = true;
    const r = await cli(["status", "--insecure-localhost"]);
    expect(r.exit).toBe(3);
    expect(r.out).toContain("does not accept this computer");
  });

  it("does not talk to a plain http address unless the flag is given again", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const before = api.received.length;
    const r = await cli(["status"]);
    expect(r.exit).toBe(1);
    expect(api.received.length).toBe(before);
  });
});

describe("run and rehearse", () => {
  it("say what to do when this computer is not paired", async () => {
    for (const command of ["run", "rehearse"]) {
      const r = await cli([command]);
      expect(r.exit).toBe(1);
      expect(r.out).toContain("not paired yet");
    }
  });

  it("rehearse looks at one task and reports REHEARSED; the browser profile folder is made private first", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-1", url: PROFILE }) });
    const browser = new FakeLinkedIn({ profile: "connect" });
    const r = await cli(["rehearse", "--insecure-localhost"], { openBrowser: async () => browser, signal: new AbortController().signal, pause: async () => {}, sleep: async () => {} });
    expect(r.exit).toBe(0);
    expect(api.results).toEqual([{ taskId: "t-1", body: { outcome: "REHEARSED" } }]);
    expect(browser.clicked).toEqual([]);
    expect(existsSync(settingsPaths(home).profileDir)).toBe(true);
    expect(r.out).not.toContain(api.token);
    expect(r.out).not.toContain(PROFILE);
  });

  it("run works the queue until it is stopped", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-1", url: PROFILE }) });
    const controller = new AbortController();
    const browser = new FakeLinkedIn({ profile: "connect" });
    const r = await cli(["run", "--insecure-localhost"], { openBrowser: async () => browser, signal: controller.signal, pause: async () => {}, sleep: async () => controller.abort() });
    expect(r.exit).toBe(0);
    expect(api.results).toEqual([{ taskId: "t-1", body: { outcome: "DONE", code: "REQUESTED" } }]);
  });

  it("refuses --allow-origin unless it is a local address with a port", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    for (const bad of [LINKEDIN_ORIGIN, "http://example.com:80", "http://127.0.0.1", "nonsense"]) {
      const r = await cli(["rehearse", "--insecure-localhost", "--allow-origin", bad]);
      expect(r.exit, bad).toBe(1);
      expect(r.out).toContain("--allow-origin takes an address like");
    }
    expect(api.received.filter((x) => x.route === "claim")).toHaveLength(0);
  });

  it("opens the profile on the local stand-in page only when --allow-origin names it", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedTask("CHECK_CONNECTION", { id: "t-1", url: PROFILE }) });
    const controller = new AbortController();
    const browser = new FakeLinkedIn({ profile: "pending" }, { allowOrigin: "http://127.0.0.1:4010" });
    const r = await cli(["run", "--insecure-localhost", "--allow-origin", "http://127.0.0.1:4010"], { openBrowser: async () => browser, signal: controller.signal, pause: async () => {}, sleep: async () => controller.abort() });
    expect(r.exit).toBe(0);
    expect(browser.calls.find((c) => c.op === "open")?.url).toBe("http://127.0.0.1:4010/in/test-person-4711");
    expect(api.results).toEqual([{ taskId: "t-1", body: { outcome: "DONE", code: "STILL_PENDING" } }]);
  });

  it("without --allow-origin the profile is opened at the address the server handed out, and the stand-in origin is not allowed", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedTask("CHECK_CONNECTION", { id: "t-1", url: PROFILE }) });
    const controller = new AbortController();
    const browser = new FakeLinkedIn({ profile: "pending" });
    await cli(["run", "--insecure-localhost"], { openBrowser: async () => browser, signal: controller.signal, pause: async () => {}, sleep: async () => controller.abort() });
    expect(browser.calls.find((c) => c.op === "open")?.url).toBe(PROFILE);
  });

  it("an unexpected error stops the program with a fixed sentence and prints no error text", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedTask("CHECK_CONNECTION", { id: "t-1", url: PROFILE }) });
    const r = await cli(["run", "--insecure-localhost"], {
      openBrowser: async () => new FakeLinkedIn({ profile: "pending" }),
      signal: new AbortController().signal,
      pause: async () => {},
      sleep: async () => {
        throw new Error("secret detail https://example.test/x");
      },
    });
    expect(r.exit).toBe(1);
    expect(r.out).toContain("An unexpected error stopped the program.");
    expect(r.out).not.toContain("secret detail");
  });
});

describe("help", () => {
  it("prints the usage with no command and for a command that does not exist", async () => {
    const none = await cli([]);
    expect(none.exit).toBe(1);
    expect(none.out).toContain(USAGE);
    const help = await cli(["--help"]);
    expect(help.exit).toBe(0);
    const unknown = await cli(["send"]);
    expect(unknown.exit).toBe(1);
    expect(unknown.out).toContain("is not a command");
  });

  it("refuses an option it does not know", async () => {
    const r = await cli(["pair", CODE, "--bogus", "x"]);
    expect(r.exit).toBe(1);
    expect(r.out).toContain("That option is not known");
  });

  it("the usage lists the five commands and nothing that sends by itself", () => {
    for (const word of ["pair", "run", "rehearse", "status", "unpair"]) expect(USAGE).toContain(word);
  });
});

describe("the files", () => {
  it("the settings file holds exactly the fields that are needed", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const parsed = JSON.parse(await readFile(settingsPaths(home).file, "utf8"));
    expect(Object.keys(parsed).sort()).toEqual(["api_url", "device_id", "label", "paired_at", "token", "version"]);
  });
});

describe("pair: the program says where it sends the code", () => {
  it("prints the dashboard's host BEFORE the pairing code is sent", async () => {
    api.codes.add(CODE);
    const lines: string[] = [];
    const real = globalThis.fetch;
    const spy = (async (...args: Parameters<typeof fetch>) => {
      lines.push("<request>");
      return real(...args);
    }) as typeof fetch;
    const out: string[] = [];
    const exit = await main(pairArgs(), { home, stdout: { write: (s: string) => (out.push(s), lines.push(s)) }, fetch: spy });
    expect(exit).toBe(0);
    const told = lines.findIndex((l) => l.includes(new URL(api.origin).host));
    const sent = lines.indexOf("<request>");
    expect(told).toBeGreaterThanOrEqual(0);
    expect(told).toBeLessThan(sent);
    expect(out.join("")).not.toContain(CODE);
  });

  it("says plainly that a plain http address is for this computer only", async () => {
    api.codes.add(CODE);
    expect((await cli(pairArgs())).out).toContain("plain http, this computer only");
  });
});

describe("unpair: leftovers", () => {
  it("also deletes a half-written copy of the settings file", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    writeFileSync(settingsPaths(home).tempFile, "{}");
    expect((await cli(["unpair"])).exit).toBe(0);
    expect(existsSync(settingsPaths(home).tempFile)).toBe(false);
    expect(existsSync(settingsPaths(home).file)).toBe(false);
  });

  it("deletes a leftover copy even when there is no settings file any more", async () => {
    mkdirSync(settingsPaths(home).dir, { recursive: true });
    writeFileSync(settingsPaths(home).tempFile, "{}");
    await cli(["unpair"]);
    expect(existsSync(settingsPaths(home).tempFile)).toBe(false);
  });
});

describe("stopping: Ctrl+C, a termination request and the closing of the terminal window", () => {
  const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

  it.each(SIGNALS)("%s: the first one stops the program after the current step; the second one leaves with 130", async (name) => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const before = SIGNALS.map((n) => process.listenerCount(n));
    const exits: number[] = [];
    let abortedAfterFirst = false;
    const r = await cli(["run", "--insecure-localhost"], {
      openBrowser: async () => new FakeLinkedIn({ profile: "connect" }),
      pause: async () => {},
      exit: (code: number) => void exits.push(code),
      sleep: async (_ms: number, signal: AbortSignal) => {
        process.emit(name);
        abortedAfterFirst = signal.aborted;
        expect(exits).toEqual([]);
        process.emit(name);
      },
    });
    expect(abortedAfterFirst).toBe(true);
    expect(exits).toEqual([130]);
    expect(r.exit).toBe(0);
    expect(r.out).toContain("Stopping after the current step.");
    // the handlers are removed again
    expect(SIGNALS.map((n) => process.listenerCount(n))).toEqual(before);
  });

  it("the handlers are installed for all three signals while the program runs", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const during: number[] = [];
    const before = SIGNALS.map((n) => process.listenerCount(n));
    await cli(["run", "--insecure-localhost"], {
      openBrowser: async () => new FakeLinkedIn({ profile: "connect" }),
      pause: async () => {},
      sleep: async (_ms: number, signal: AbortSignal) => {
        during.push(...SIGNALS.map((n) => process.listenerCount(n)));
        process.emit("SIGINT");
        expect(signal.aborted).toBe(true);
      },
    });
    expect(during).toEqual(before.map((n) => n + 1));
  });
});

describe("one program at a time", () => {
  const lockFile = () => settingsPaths(home).lockFile;

  it("refuses to start while another program that is still running holds the lock, and touches nothing", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    writeFileSync(lockFile(), "4242\n");
    const before = api.received.length;
    const r = await cli(["run", "--insecure-localhost"], { isAlive: (pid: number) => pid === 4242, openBrowser: async () => new FakeLinkedIn() });
    expect(r.exit).toBe(1);
    expect(r.out).toContain("Another companion program is already running");
    expect(api.received.length).toBe(before);
    expect(await readFile(lockFile(), "utf8")).toBe("4242\n");
  });

  it("replaces a stale lock whose program is not running any more", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    writeFileSync(lockFile(), "4242\n");
    const controller = new AbortController();
    const r = await cli(["run", "--insecure-localhost"], { isAlive: () => false, openBrowser: async () => new FakeLinkedIn({ profile: "pending" }), signal: controller.signal, sleep: async () => controller.abort(), pause: async () => {} });
    expect(r.exit).toBe(0);
    expect(existsSync(lockFile())).toBe(false); // released at the end
  });

  it("holds the lock while it runs (it holds this process's id) and releases it afterwards, also after an error", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const seen: string[] = [];
    const controller = new AbortController();
    await cli(["run", "--insecure-localhost"], {
      openBrowser: async () => new FakeLinkedIn({ profile: "pending" }),
      signal: controller.signal,
      pause: async () => {},
      sleep: async () => {
        seen.push((await readFile(lockFile(), "utf8")).trim());
        controller.abort();
      },
    });
    expect(seen).toEqual([String(process.pid)]);
    expect(existsSync(lockFile())).toBe(false);

    const failing = await cli(["run", "--insecure-localhost"], { openBrowser: async () => new FakeLinkedIn(), checkBrowser: async () => { throw new Error("no browser"); }, signal: new AbortController().signal });
    expect(failing.exit).toBe(1);
    expect(existsSync(lockFile())).toBe(false);
  });

  it("a rehearsal takes the lock too", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    writeFileSync(lockFile(), "4242\n");
    const r = await cli(["rehearse", "--insecure-localhost"], { isAlive: () => true, openBrowser: async () => new FakeLinkedIn() });
    expect(r.exit).toBe(1);
    expect(r.out).toContain("Another companion program is already running");
  });
});

describe("the browser profile folder", () => {
  it("says so when it cannot be restricted to the current user (it holds the LinkedIn login)", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const controller = new AbortController();
    const r = await cli(["run", "--insecure-localhost"], { restrict: async () => false, openBrowser: async () => new FakeLinkedIn({ profile: "pending" }), signal: controller.signal, sleep: async () => controller.abort(), pause: async () => {} });
    expect(r.out).toContain("could not restrict who can read the browser profile folder");
    expect(r.out).toContain(settingsPaths(home).profileDir);
  });

  it("stays silent when it could be restricted", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const controller = new AbortController();
    const r = await cli(["run", "--insecure-localhost"], { openBrowser: async () => new FakeLinkedIn({ profile: "pending" }), signal: controller.signal, sleep: async () => controller.abort(), pause: async () => {} });
    expect(r.out).not.toContain("could not restrict");
  });
});

describe("the browser check and the record of sent messages, through the command line", () => {
  it("the check runs before anything is claimed; when it fails nothing is claimed", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const claimsAtCheck: number[] = [];
    const r = await cli(["run", "--insecure-localhost"], {
      openBrowser: async () => new FakeLinkedIn(),
      checkBrowser: async () => {
        claimsAtCheck.push(api.received.filter((x) => x.route === "claim").length);
        throw new Error("Chrome is missing");
      },
      signal: new AbortController().signal,
    });
    expect(claimsAtCheck).toEqual([0]);
    expect(r.exit).toBe(1);
    expect(api.received.filter((x) => x.route === "claim")).toHaveLength(0);
    expect(r.out).not.toContain("Chrome is missing");
  });

  it("a MESSAGE that is sent is recorded in sent-tasks.log (the id and nothing else); the same task handed out again is refused", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    const task = claimedMessage({ id: "t-msg", url: PROFILE, text: TEXT, hash: sha256(TEXT) });

    api.claims.push({ task });
    const first = new FakeLinkedIn({ profile: "connected" });
    const controller = new AbortController();
    const r1 = await cli(["run", "--insecure-localhost"], { openBrowser: async () => first, signal: controller.signal, pause: async () => {}, sleep: async () => controller.abort() });
    expect(r1.exit).toBe(0);
    expect(api.results[0]).toMatchObject({ taskId: "t-msg", body: { outcome: "DONE", code: "DELIVERED" } });
    expect(first.sent).toHaveLength(1);
    expect(await readFile(settingsPaths(home).sentFile, "utf8")).toBe("t-msg\n");

    api.claims.push({ task });
    const second = new FakeLinkedIn({ profile: "connected" });
    const r2 = await cli(["run", "--insecure-localhost"], { openBrowser: async () => second, signal: new AbortController().signal, pause: async () => {}, sleep: async () => {}, waitForPerson: async () => {} });
    expect(r2.exit).toBe(2);
    expect(api.results[1]).toMatchObject({ taskId: "t-msg", body: { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" } });
    expect(second.sent).toEqual([]);
    expect(second.calls.filter((c) => c.op !== "close")).toEqual([]);
    expect(await readFile(settingsPaths(home).sentFile, "utf8")).toBe("t-msg\n");
  });

  it("a rehearsal of a MESSAGE writes nothing to the record", async () => {
    api.codes.add(CODE);
    await cli(pairArgs());
    api.claims.push({ task: claimedMessage({ id: "t-msg", url: PROFILE, text: TEXT, hash: sha256(TEXT) }) });
    await cli(["rehearse", "--insecure-localhost"], { openBrowser: async () => new FakeLinkedIn({ profile: "connected" }), signal: new AbortController().signal, pause: async () => {}, sleep: async () => {} });
    expect(existsSync(settingsPaths(home).sentFile)).toBe(false);
  });
});

describe("waiting for a person", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("with no terminal it does NOT return at once: the window is kept for a fixed time", async () => {
    const said: string[] = [];
    const waits: number[] = [];
    let release: () => void = () => {};
    const sleep = (ms: number) => {
      waits.push(ms);
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    let done = false;
    const promise = waitForPersonDefault(new AbortController().signal, (l) => said.push(l), { isTTY: false, sleep }).then(() => {
      done = true;
    });
    await tick();
    expect(done).toBe(false);
    expect(waits).toEqual([NO_TERMINAL_WAIT_MS]);
    expect(NO_TERMINAL_WAIT_MS).toBe(600_000);
    expect(said.join(" ")).toContain("No terminal is attached");
    release();
    await promise;
    expect(done).toBe(true);
  });

  it("with no terminal it still ends at once when the program is told to stop", async () => {
    const controller = new AbortController();
    controller.abort();
    let slept = false;
    await waitForPersonDefault(controller.signal, () => undefined, { isTTY: false, sleep: async () => void (slept = true) });
    expect(slept).toBe(false);
  });

  it("with a terminal it waits for Enter", async () => {
    const input = new PassThrough();
    const said: string[] = [];
    let done = false;
    const promise = waitForPersonDefault(new AbortController().signal, (l) => said.push(l), { isTTY: true, input }).then(() => {
      done = true;
    });
    await tick();
    expect(done).toBe(false);
    expect(said).toEqual(["Press Enter here when you are done."]);
    input.write("\n");
    await promise;
    expect(done).toBe(true);
  });

  it("with a terminal it also ends when the program is told to stop", async () => {
    const input = new PassThrough();
    const controller = new AbortController();
    const promise = waitForPersonDefault(controller.signal, () => undefined, { isTTY: true, input });
    await tick();
    controller.abort();
    await promise;
  });
});
