/**
 * The settings folder: the single-instance lock, the record of sent messages, the leftover copy of the settings file, and who may reach the folder. Every test uses a throw-away home folder.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SettingsError, acquireRunLock, deleteSettings, describeSettingsAccess, ensurePrivateDir, fileSentLog, restrictToCurrentUser, saveSettings, settingsPaths } from "../src/settings.mjs";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "stoolgtm-settings-test-"));
  mkdirSync(settingsPaths(home).dir, { recursive: true });
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const TOKEN = `stc_${"a".repeat(64)}`;
const settings = { version: 1, api_url: "https://dashboard.example.com", device_id: "d-1", token: TOKEN, label: "Test laptop", paired_at: new Date().toISOString() };

describe("the single-instance lock", () => {
  it("is created with this process's id and removed on release", async () => {
    const lock = await acquireRunLock(home, { pid: 111 });
    expect(lock.acquired).toBe(true);
    expect((await readFile(settingsPaths(home).lockFile, "utf8")).trim()).toBe("111");
    if (lock.acquired) await lock.release();
    expect(existsSync(settingsPaths(home).lockFile)).toBe(false);
  });

  it("is refused while the program that holds it is still running", async () => {
    await acquireRunLock(home, { pid: 111 });
    const second = await acquireRunLock(home, { pid: 222, isAlive: (pid) => pid === 111 });
    expect(second.acquired).toBe(false);
    expect((await readFile(settingsPaths(home).lockFile, "utf8")).trim()).toBe("111");
  });

  it("a stale lock, whose program is not running, is replaced", async () => {
    await acquireRunLock(home, { pid: 111 });
    const second = await acquireRunLock(home, { pid: 222, isAlive: () => false });
    expect(second.acquired).toBe(true);
    expect((await readFile(settingsPaths(home).lockFile, "utf8")).trim()).toBe("222");
  });

  it.each(["", "garbage", "-5", "0"])("a lock file that holds %j is not a process id: it is stale and is replaced", async (content) => {
    writeFileSync(settingsPaths(home).lockFile, content);
    const lock = await acquireRunLock(home, { pid: 333, isAlive: () => true });
    expect(lock.acquired).toBe(true);
  });

  it("a lock file that starts with a process id that is running is respected", async () => {
    writeFileSync(settingsPaths(home).lockFile, "12abc ");
    expect((await acquireRunLock(home, { pid: 333, isAlive: (pid) => pid === 12 })).acquired).toBe(false);
  });

  it("a lock that holds this very process's id is not a reason to refuse (the program was killed and the id came round again)", async () => {
    writeFileSync(settingsPaths(home).lockFile, "444\n");
    expect((await acquireRunLock(home, { pid: 444, isAlive: () => true })).acquired).toBe(true);
  });

  it("release removes only a lock that still holds this process's id", async () => {
    const lock = await acquireRunLock(home, { pid: 111 });
    writeFileSync(settingsPaths(home).lockFile, "999\n"); // another program took over after this one was thought dead
    if (lock.acquired) await lock.release();
    expect((await readFile(settingsPaths(home).lockFile, "utf8")).trim()).toBe("999");
  });

  it("the real process test: the running test process counts as alive, a process id that does not exist does not", async () => {
    writeFileSync(settingsPaths(home).lockFile, `${process.pid}\n`);
    expect((await acquireRunLock(home, { pid: process.pid + 1 })).acquired).toBe(false);
    writeFileSync(settingsPaths(home).lockFile, "2147483646\n");
    expect((await acquireRunLock(home, { pid: process.pid })).acquired).toBe(true);
  });
});

describe("the record of sent messages", () => {
  it("holds the task ids, one per line, and nothing else", async () => {
    const log = fileSentLog(home);
    expect(await log.has("t-1")).toBe(false);
    await log.add("t-1");
    await log.add("t-10");
    expect(await readFile(settingsPaths(home).sentFile, "utf8")).toBe("t-1\nt-10\n");
    expect(await log.has("t-1")).toBe(true);
    expect(await log.has("t-10")).toBe(true);
    expect(await log.has("t-100")).toBe(false);
    expect(await log.has("t")).toBe(false);
  });

  it("is read again from disk each time (a second program or a restart sees it)", async () => {
    await fileSentLog(home).add("t-1");
    expect(await fileSentLog(home).has("t-1")).toBe(true);
  });

  it("refuses an id that could not be one (no new line, no spaces) and never matches one", async () => {
    const log = fileSentLog(home);
    for (const bad of ["", "a b", "a\nb", "x".repeat(65), "t-1\nt-2", "../x"]) {
      await expect(log.add(bad), JSON.stringify(bad)).rejects.toBeInstanceOf(SettingsError);
      expect(await log.has(bad)).toBe(false);
    }
    expect(existsSync(settingsPaths(home).sentFile)).toBe(false);
  });

  it("a record that cannot be read is an error, never 'nothing sent'", async () => {
    mkdirSync(settingsPaths(home).sentFile); // a folder where the file should be
    await expect(fileSentLog(home).has("t-1")).rejects.toBeInstanceOf(SettingsError);
  });
});

describe("the leftover copy of the settings file", () => {
  it("saveSettings writes the copy first and moves it into place, and deleteSettings removes both", async () => {
    await saveSettings(settings, home);
    expect(existsSync(settingsPaths(home).tempFile)).toBe(false);
    expect(existsSync(settingsPaths(home).file)).toBe(true);
    writeFileSync(settingsPaths(home).tempFile, "{}");
    expect(await deleteSettings(home)).toBe(true);
    expect(existsSync(settingsPaths(home).file)).toBe(false);
    expect(existsSync(settingsPaths(home).tempFile)).toBe(false);
    expect(await deleteSettings(home)).toBe(false);
  });
});

describe("who may reach the settings folder", () => {
  it("restrictToCurrentUser leaves the current account and nobody else, and never an empty list", async () => {
    const dir = join(home, "restricted");
    mkdirSync(dir);
    const before = await describeSettingsAccess(dir);
    expect(await restrictToCurrentUser(dir, true)).toBe(true);
    const after = await describeSettingsAccess(dir);
    if (before.kind === "windows" && after.kind === "windows") {
      expect(before.inherited).toBe(true); // a fresh folder inherits from the one above
      expect(after.inherited).toBe(false);
      expect(after.principals).toHaveLength(1);
      expect(after.principals[0].toLowerCase()).toContain(userInfo().username.toLowerCase());
      // still usable by the current user: the program can write into it
      writeFileSync(join(dir, "probe.txt"), "ok");
    } else {
      expect(after).toEqual({ kind: "posix", mode: 0o700 });
    }
  });

  it("a file is restricted the same way", async () => {
    const file = join(home, "a-file.txt");
    writeFileSync(file, "x");
    expect(await restrictToCurrentUser(file, false)).toBe(true);
    const access = await describeSettingsAccess(file);
    if (access.kind === "windows") {
      expect(access.principals).toHaveLength(1);
      expect(access.inherited).toBe(false);
    } else {
      expect(access).toEqual({ kind: "posix", mode: 0o600 });
    }
    expect(await readFile(file, "utf8")).toBe("x");
  });

  it("returns false, and throws nothing, for a path that does not exist", async () => {
    expect(await restrictToCurrentUser(join(home, "missing"), true)).toBe(false);
  });

  it("ensurePrivateDir creates the folder and returns what the restriction said", async () => {
    const dir = join(home, "a", "b");
    expect(await ensurePrivateDir(dir, async () => false)).toBe(false);
    expect(existsSync(dir)).toBe(true);
    expect(await ensurePrivateDir(dir)).toBe(true);
  });
});
