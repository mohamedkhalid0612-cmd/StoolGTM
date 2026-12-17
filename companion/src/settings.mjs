/**
 * The settings file and the browser profile folder: the ONLY things the program writes outside the `companion/` folder.
 *
 *   <home>/.stoolgtm-companion/settings.json    the API address, the device token (the one secret), the device label, and an optional path to Chrome
 *   <home>/.stoolgtm-companion/chrome-profile/  the dedicated Chrome profile: the LinkedIn login lives here, on this computer's disk, and nowhere else
 *   <home>/.stoolgtm-companion/run.lock         the process id of the program that is running (one program at a time may use the browser profile)
 *   <home>/.stoolgtm-companion/sent-tasks.log   the ids (and nothing else) of the messages for which Send was pressed: a task in it is never sent again
 *
 * The folder and the file get the strictest permissions the operating system gives: mode 700 and 600 on Linux and macOS, and on Windows the current account is granted explicitly and then the
 * inherited permissions are removed so that only the current user is left (the list is never left empty). The token is written once at pairing and is never printed.
 *
 * This is the ONLY file of the companion that starts another program (execFile, with fixed arguments and no shell): icacls and whoami from the Windows system folder.
 */
import { execFile } from "node:child_process";
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, platform, userInfo } from "node:os";
import { join } from "node:path";
import { DEVICE_TOKEN_RE } from "./protocol.mjs";

export const SETTINGS_DIR_NAME = ".stoolgtm-companion";
export const SETTINGS_VERSION = 1;

/** A damaged or unreadable settings file. The message is plain and never holds the file's content. */
export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = "SettingsError";
  }
}

/** @param {string} [home] the person's home folder (the tests pass a temporary folder) */
export function settingsPaths(home = homedir()) {
  const dir = join(home, SETTINGS_DIR_NAME);
  return { dir, file: join(dir, "settings.json"), tempFile: join(dir, "settings.json.new"), profileDir: join(dir, "chrome-profile"), lockFile: join(dir, "run.lock"), sentFile: join(dir, "sent-tasks.log") };
}

const SYSTEM_ICACLS = "C:\\Windows\\System32\\icacls.exe";
const SYSTEM_WHOAMI = "C:\\Windows\\System32\\whoami.exe";

/** Runs a program with fixed arguments and no shell. @returns {Promise<string>} what it printed */
const runProgram = (program, args) =>
  new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, timeout: 20_000 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });

/** The security identifier (SID) of the current Windows account, or null when it cannot be read. */
async function currentSid() {
  try {
    const out = await runProgram(SYSTEM_WHOAMI, ["/user", "/fo", "csv", "/nh"]);
    return /"(S-1-[0-9-]+)"/.exec(out)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Who may reach a file or folder, as plain facts (for the tests, and for anyone who wants to check the settings folder). POSIX: the permission bits. Windows: the accounts in the access list
 * (read with icacls from the system folder, no shell) and whether any of the entries is inherited from the folder above.
 * @param {string} path
 * @returns {Promise<{ kind: "posix", mode: number } | { kind: "windows", principals: string[], inherited: boolean }>}
 */
export async function describeSettingsAccess(path) {
  if (platform() !== "win32") return { kind: "posix", mode: (await stat(path)).mode & 0o777 };
  const out = await runProgram(SYSTEM_ICACLS, [path]);
  const principals = [];
  for (const raw of out.split(/\r?\n/)) {
    const line = (raw.startsWith(path) ? raw.slice(path.length) : raw).trim();
    const m = /^(.+?):\(/.exec(line);
    if (m) principals.push(m[1]);
  }
  return { kind: "windows", principals, inherited: /\(I\)/.test(out) };
}

/**
 * Restricts a file or folder to the current user. POSIX: chmod. Windows: the current account is granted full control by its SID (the name only when the SID cannot be read) FIRST, and only
 * then is inheritance removed, so the access list is never empty. Returns false when the restriction could not be applied (the caller tells the person); it never throws.
 * @param {string} path
 * @param {boolean} isDir
 */
export async function restrictToCurrentUser(path, isDir) {
  try {
    if (platform() !== "win32") {
      await chmod(path, isDir ? 0o700 : 0o600);
      return true;
    }
    if (!existsSync(SYSTEM_ICACLS)) return false;
    const sid = await currentSid();
    const who = sid === null ? userInfo().username : `*${sid}`;
    await runProgram(SYSTEM_ICACLS, [path, "/grant:r", `${who}:${isDir ? "(OI)(CI)F" : "F"}`]);
    await runProgram(SYSTEM_ICACLS, [path, "/inheritance:r"]);
    return true;
  } catch {
    return false;
  }
}

/** Makes sure a folder exists and is private to the current user. @returns {Promise<boolean>} true when the restriction is in place */
export async function ensurePrivateDir(dir, restrict = restrictToCurrentUser) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return restrict(dir, true);
}

/**
 * @typedef {Object} Settings
 * @property {number} version
 * @property {string} api_url        the API origin
 * @property {string} device_id
 * @property {string} token          the device token (secret)
 * @property {string} label
 * @property {string} paired_at
 * @property {string} [chrome_path]  an optional path to the Chrome program (the default is the Chrome that is installed)
 */

function checkSettings(raw) {
  const s = raw;
  const ok =
    typeof s === "object" &&
    s !== null &&
    s.version === SETTINGS_VERSION &&
    typeof s.api_url === "string" &&
    s.api_url !== "" &&
    typeof s.device_id === "string" &&
    s.device_id !== "" &&
    typeof s.token === "string" &&
    DEVICE_TOKEN_RE.test(s.token) &&
    typeof s.label === "string" &&
    typeof s.paired_at === "string" &&
    (s.chrome_path === undefined || (typeof s.chrome_path === "string" && s.chrome_path !== "" && s.chrome_path.length <= 500));
  if (!ok) throw new SettingsError("The settings file is damaged. Run the unpair command and pair again.");
  return s;
}

/** The settings, or null when this computer is not paired. @returns {Promise<Settings | null>} */
export async function loadSettings(home = homedir()) {
  const { file } = settingsPaths(home);
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new SettingsError("The settings file could not be read.");
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SettingsError("The settings file is damaged. Run the unpair command and pair again.");
  }
  return checkSettings(parsed);
}

/**
 * Writes the settings: the folder is made private first, the file is written next to its final place with mode 600 and then moved into place.
 * @param {Settings} settings
 * @returns {Promise<{ restricted: boolean }>} `restricted` is false when the operating system did not let the program restrict the permissions
 */
export async function saveSettings(settings, home = homedir(), restrict = restrictToCurrentUser) {
  checkSettings(settings);
  const { dir, file } = settingsPaths(home);
  const dirRestricted = await ensurePrivateDir(dir, restrict);
  const temp = settingsPaths(home).tempFile;
  await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const fileRestricted = await restrict(temp, false);
  await rename(temp, file);
  return { restricted: dirRestricted && fileRestricted };
}

/** Forgets the settings file (the token), and a leftover half-written copy of it. The browser profile folder is left alone. @returns {Promise<boolean>} true when a file was there */
export async function deleteSettings(home = homedir()) {
  const { file, tempFile } = settingsPaths(home);
  const existed = existsSync(file) || existsSync(tempFile);
  await rm(file, { force: true });
  await rm(tempFile, { force: true });
  return existed;
}

const defaultIsAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/**
 * The single-instance lock: only one program at a time may use the browser profile. The lock file is created exclusively and holds the process id. A lock whose process is not running any more
 * (the program was killed) is stale and is replaced.
 * @param {string} [home]
 * @param {{ pid?: number, isAlive?: (pid: number) => boolean }} [options]
 * @returns {Promise<{ acquired: true, release: () => Promise<void> } | { acquired: false }>}
 */
export async function acquireRunLock(home = homedir(), { pid = process.pid, isAlive = defaultIsAlive } = {}) {
  const { dir, lockFile } = settingsPaths(home);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await writeFile(lockFile, `${pid}\n`, { flag: "wx", mode: 0o600 });
      return {
        acquired: true,
        release: async () => {
          const holder = Number.parseInt(await readFile(lockFile, "utf8").catch(() => ""), 10);
          if (holder === pid) await rm(lockFile, { force: true });
        },
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw new SettingsError("The program could not create its lock file in the settings folder.");
    }
    const text = await readFile(lockFile, "utf8").catch(() => "");
    const other = Number.parseInt(text, 10);
    if (Number.isInteger(other) && other > 0 && other !== pid && isAlive(other)) return { acquired: false };
    // stale: its program is gone. It is removed only if it still holds what was just read (a program that started in the meantime keeps its lock).
    if ((await readFile(lockFile, "utf8").catch(() => "")) === text) await rm(lockFile, { force: true });
  }
  return { acquired: false };
}

const TASK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The local record of the messages for which Send was pressed: one task id per line, nothing else. A MESSAGE whose id is in it is never sent again, whatever the dashboard says (defence in
 * depth against a task that is handed out twice).
 * @param {string} [home]
 */
export function fileSentLog(home = homedir()) {
  const { sentFile } = settingsPaths(home);
  return {
    /** @param {string} taskId */
    async has(taskId) {
      if (!TASK_ID_RE.test(taskId)) return false;
      const text = await readFile(sentFile, "utf8").catch((error) => {
        if (error?.code === "ENOENT") return "";
        throw new SettingsError("The record of sent messages could not be read.");
      });
      return text.split("\n").includes(taskId);
    },
    /** Appends the id and makes sure it is on disk before the caller goes on. @param {string} taskId */
    async add(taskId) {
      if (!TASK_ID_RE.test(taskId)) throw new SettingsError("The record of sent messages cannot hold this task id.");
      const handle = await open(sentFile, "a", 0o600);
      try {
        await handle.appendFile(`${taskId}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
  };
}
