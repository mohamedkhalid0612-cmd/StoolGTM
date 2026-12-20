/** The Windows companion invokes this bridge with a single JSON request on stdin. */
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { ApiProblem, CompanionApi, validateApiUrl } from "../src/api.mjs";
import { main, NO_TERMINAL_WAIT_MS } from "../src/cli.mjs";
import { UNAUTHORIZED_TEXT } from "../src/messages.mjs";
import { deleteSettings, loadSettings } from "../src/settings.mjs";

const input = createInterface({ input: process.stdin, terminal: false });
const controller = new AbortController();

const desktop = {
  signal: controller.signal,
  waitForPerson: () => delay(NO_TERMINAL_WAIT_MS, undefined, { signal: controller.signal, ref: false }).catch(() => {}),
  stdout: {
    write(line) {
      const text = line.trim();
      if (text.startsWith("Sending the pairing code") || text.startsWith("Next: run  rehearse")) return;
      if (text === UNAUTHORIZED_TEXT) {
        console.log("This computer was removed. Choose Forget pairing and connect again from Connections.");
      } else if (text.startsWith("Running. Press Ctrl+C")) {
        console.log("Companion running. Use Stop to finish the current task and pause this computer.");
      } else if (text.includes("using this Chrome profile") || text.startsWith("Another companion program is already running")) {
        console.log("Another companion is using the LinkedIn browser. Close it and try again.");
      } else {
        process.stdout.write(line);
      }
    },
  },
};

async function run({ action, api, code, devices }) {
  if (action === "pair") {
    const address = validateApiUrl(api, { insecureLocalhost: true });
    if (!address.ok) throw new Error(address.message);
    const settings = await loadSettings();
    if (settings) {
      if (settings.api_url !== address.origin) throw new Error("This computer is paired to another dashboard. Remove that pairing from the desktop companion first.");
      const existing = new CompanionApi({ baseUrl: settings.api_url, token: settings.token });
      try {
        await existing.heartbeat();
        throw new Error("This computer is already paired. Use Switch LinkedIn account on Connections to open its browser.");
      } catch (error) {
        if (!(error instanceof ApiProblem) || error.kind !== "UNAUTHORIZED") throw error;
      }
      await deleteSettings();
    }
    const args = ["pair", code, "--api", address.origin];
    if (address.origin.startsWith("http:")) args.push("--insecure-localhost");
    if (await main(args, desktop) !== 0) return 1;
    return main(["account"], desktop);
  }

  const settings = await loadSettings();
  if (!settings) throw new Error("Connect this computer from Connections first.");
  const address = validateApiUrl(settings.api_url, { insecureLocalhost: true });
  if (!address.ok) throw new Error(address.message);
  const client = new CompanionApi({ baseUrl: address.origin, token: settings.token });

  if (action === "account") {
    if (address.origin !== api || !Array.isArray(devices) || !devices.includes(settings.device_id)) {
      throw new Error("This computer is paired to a different workspace. Open Connections in that workspace to switch accounts.");
    }
    if ((await client.heartbeat()).state === "ACTIVE") {
      throw new Error("Pause LinkedIn outreach in Connections before switching accounts.");
    }
    return main(["account"], desktop);
  }

  if (action === "run") {
    const args = ["run"];
    if (address.origin.startsWith("http:")) args.push("--insecure-localhost");
    return main(args, desktop);
  }

  if (action === "unpair") {
    try {
      await client.heartbeat();
    } catch (error) {
      if (!(error instanceof ApiProblem) || error.kind !== "UNAUTHORIZED") throw error;
      await deleteSettings();
      console.log("Local pairing removed.");
      return 0;
    }
    throw new Error("Remove this computer from its workspace Connections page first.");
  }

  throw new Error("Unknown desktop action.");
}

input.once("line", (line) => {
  input.on("line", (message) => {
    if (message === "stop") controller.abort();
  });
  Promise.resolve().then(() => run(JSON.parse(line))).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.log(error instanceof ApiProblem ? error.message : error instanceof Error ? error.message : "The companion could not complete this action.");
    process.exitCode = 1;
  }).finally(() => {
    input.close();
    process.stdin.unref?.();
    process.stdin.pause();
  });
});
input.on("close", () => controller.abort());
