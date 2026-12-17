/**
 * Fixture tests for safety-scan rule S22 (CR-016 phase E3, WS-SEC, decisions D8 and D10) and the narrowed rule S21.
 * The LinkedIn companion is a Node program in `companion/` that drives the person's own Chrome. S21 (no browser automation, no cookie write) keeps applying to every folder
 * except `companion/`; S22 holds `companion/` to its own list: no cookie or storage access, no CAPTCHA, proxy, stealth or fingerprint tooling, no flag that switches a protection off,
 * no eval, only a short allow-list of process.env names, and no network call or host written as a literal. LinkedIn hosts may be named only in the reviewed S14 files.
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there; the last case runs it on this repository.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

interface Hit { rule: string; file: string; detail: string }
interface Result { code: number | null; out: string; hits: Hit[] }

/** Writes the files (and empty folders) into a temporary project and runs the scan there. */
function scan(files: Record<string, string>, emptyDirs: string[] = []): Result {
  const dir = mkdtempSync(join(tmpdir(), "scan-cr016-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  for (const d of emptyDirs) mkdirSync(join(dir, d), { recursive: true });
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const hits: Hit[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^ {2}\[(.+?)\] (.+?): (.*)$/.exec(line);
    if (m) hits.push({ rule: m[1], file: m[2], detail: m[3] });
  }
  return { code: r.status, out, hits };
}
const rulesOf = (r: Result, file: string): string[] => r.hits.filter((h) => h.file === file).map((h) => h.rule);
const clean = (r: Result): string => (r.code === 0 ? "" : r.out);

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const COOKIE = "S22 no cookie or storage access";
const TOOLING = "S22 no evasion, proxy or CAPTCHA tooling";
const PKG = "S22 no evasion, proxy, CAPTCHA or cookie package";
const ONLY = "S22 only playwright-core drives the browser";
const BYPASS = "S22 no browser security bypass";
const EVAL = "S22 no eval";
const ENV = "S22 process.env allow-list";
const NET = "S22 no network call to a literal host";
const LIT = "S22 no literal host in companion code";
const LI = "https://www.linkedin.com/in/someone";

/** Runs every case as its own file in companion/src (or the given folder) in ONE scan and checks that each file carries its rule. */
function expectEach(cases: ReadonlyArray<readonly [string, string, string]>, dir = "companion/src"): void {
  const files: Record<string, string> = {};
  cases.forEach(([, code], i) => { files[`${dir}/c${i}.mjs`] = code; });
  const r = scan(files);
  expect(r.code, r.out).toBe(1);
  cases.forEach(([name, , rule], i) => expect(rulesOf(r, `${dir}/c${i}.mjs`), name).toContain(rule));
}

describe("S21 narrowed: everything except companion/ keeps the rule", () => {
  it("fails for playwright-core (or any automation package) in the ROOT package.json, in every section", () => {
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const name of ["playwright-core", "playwright", "puppeteer", "puppeteer-core"]) {
        const r = scan({ "package.json": JSON.stringify({ name: "x", [section]: { [name]: "1.0.0" } }), "companion/package.json": JSON.stringify({ name: "c", dependencies: { "playwright-core": "1.0.0" } }) });
        expect(r.code, `${section} ${name}`).toBe(1);
        expect(rulesOf(r, "package.json"), `${section} ${name}`).toContain("S21 no browser automation");
        expect(rulesOf(r, "companion/package.json"), `${section} ${name}`).toEqual([]);
      }
    }
  });
  it("passes for playwright-core in companion/package.json (the exempt folder), in every section", () => {
    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const r = scan({ "package.json": JSON.stringify({ name: "x", dependencies: { zod: "4.0.0" } }), "companion/package.json": JSON.stringify({ name: "c", [section]: { "playwright-core": "1.50.0" } }) });
      expect(r.code, `${section}: ${r.out}`).toBe(0);
    }
  });
  it("fails for an automation package in any other package.json, such as one in lib/ or scripts/", () => {
    for (const path of ["lib/tool/package.json", "scripts/package.json", "app/package.json", "companion-extra/package.json", "lib/companion/package.json"]) {
      const r = scan({ [path]: JSON.stringify({ name: "x", dependencies: { "playwright-core": "1.0.0" } }) });
      expect(r.code, path).toBe(1);
      expect(rulesOf(r, path), path).toContain("S21 no browser automation");
    }
  });
  it("fails for the same import in lib, app, components, supabase/functions and tests/support, and for a folder that only looks like companion/", () => {
    const code = `import { chromium } from "playwright-core";\nexport const go = () => chromium;`;
    for (const path of ["lib/server/a.ts", "app/api/x/route.ts", "components/outreach/A.tsx", "supabase/functions/x/index.ts", "tests/support/helper.ts", "lib/companion/a.ts", "companion-extra/a.mjs", "companions/a.mjs", "src/companion/a.mjs"]) {
      const r = scan({ [path]: code });
      expect(r.code, path).toBe(1);
      expect(rulesOf(r, path), path).toContain("S21 no browser automation");
    }
  });
  it("passes for the same import inside companion/ (any depth), without an S21 finding", () => {
    for (const path of ["companion/src/browser.mjs", "companion/test/browser.test.mjs", "companion/src/deep/a/b.mjs", "companion/index.js"]) {
      const r = scan({ [path]: `import { chromium } from "playwright-core";\nconst { chromium: c2 } = require("playwright-core");\nexport const launch = async () => (await import("playwright-core")).chromium;` });
      expect(r.code, `${path}: ${r.out}`).toBe(0);
      expect(r.out).not.toMatch(/\[S21 /);
    }
  });
  it("keeps the cookie-WRITE check everywhere, companion/ included (and S22 names it too)", () => {
    for (const path of ["lib/ui/a.ts", "components/Box.tsx", "companion/src/a.mjs", "companion/test/a.test.mjs"]) {
      const r = scan({ [path]: `document.cookie = "li_at=abc";` });
      expect(r.code, path).toBe(1);
      expect(rulesOf(r, path), path).toContain("S21 no cookie writing");
    }
    expect(rulesOf(scan({ "companion/src/a.mjs": `document.cookie = "x=1";` }), "companion/src/a.mjs")).toContain(COOKIE);
  });
  it("still passes the CR-015 cases the narrowing must not touch: ordinary dependencies and imports that only look alike", () => {
    const r = scan({
      "package.json": JSON.stringify({ name: "x", dependencies: { next: "16.0.0", zod: "4.0.0" } }),
      "lib/server/a.ts": `import { z } from "zod";\nexport const chromiumNote = "a word in a string, not an import";`,
    });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22: no cookie or storage access in companion/", () => {
  it("fails for every way to read, export, write or clear cookies and storage", () => {
    expectEach([
      ["cookies() call", `export const f = (context) => context.cookies();`, COOKIE],
      ["addCookies", `export const f = (context, c) => context.addCookies(c);`, COOKIE],
      ["clearCookies", `export const f = (context) => context.clearCookies();`, COOKIE],
      ["getCookies", `export const f = (page) => getCookies(page);`, COOKIE],
      ["storageState() call", `export const f = (context) => context.storageState({ path: "state.json" });`, COOKIE],
      ["storageState option", `export const o = { storageState: "state.json" };`, COOKIE],
      ["storage_state", `export const o = { storage_state: "state.json" };`, COOKIE],
      ["document.cookie read", `export const f = () => document.cookie;`, COOKIE],
      ["document.cookie write", `document.cookie = "a=b";`, COOKIE],
      ["document['cookie']", `export const f = () => document["cookie"];`, COOKIE],
      ["cookieStore", `export const f = () => cookieStore.getAll();`, COOKIE],
      ["localStorage", `export const f = () => window.localStorage.getItem("k");`, COOKIE],
      ["sessionStorage", `export const f = () => sessionStorage.length;`, COOKIE],
      ["indexedDB", `export const f = () => indexedDB.open("db");`, COOKIE],
      ["Chrome Cookies file", `import { join } from "node:path";\nexport const p = (d) => join(d, "Default", "Cookies");`, COOKIE],
      ["Chrome Network/Cookies path", `export const p = (d) => d + "/Default/Network/Cookies";`, COOKIE],
      ["Chrome Cookies path in a template", "export const p = (d) => `${d}/Default/Cookies`;", COOKIE],
      ["Cookies-journal", `export const p = "Cookies-journal";`, COOKIE],
      ["Login Data", `export const p = (d) => d + "/Default/Login Data";`, COOKIE],
      ["Local State", `export const p = (d) => d + "/Local State";`, COOKIE],
      ["Local Storage folder", `export const p = (d) => d + "/Default/Local Storage";`, COOKIE],
      ["Session Storage folder", `export const p = ["Default", "Session Storage"];`, COOKIE],
      ["IndexedDB folder", `export const p = ["Default", "IndexedDB"];`, COOKIE],
    ]);
  });
  it("applies to .cjs, .js, .ts, .mts and test files in companion/ too", () => {
    const r = scan({
      "companion/src/a.cjs": `module.exports = (c) => c.cookies();`,
      "companion/src/b.js": `export const f = (c) => c.cookies();`,
      "companion/src/c.ts": `export const f = (c: { cookies(): unknown }) => c.cookies();`,
      "companion/src/d.mts": `export const f = (c) => c.addCookies([]);`,
      "companion/test/e.test.mjs": `export const f = () => localStorage.length;`,
    });
    expect(r.code).toBe(1);
    for (const f of ["companion/src/a.cjs", "companion/src/b.js", "companion/src/c.ts", "companion/src/d.mts", "companion/test/e.test.mjs"]) expect(rulesOf(r, f), f).toContain(COOKIE);
  });
  it("fails for a Chrome profile file or folder inside the repository", () => {
    for (const path of ["companion/profile/Default/Cookies", "companion/profile/Default/Login Data", "companion/p/Local State", "companion/p/Default/Local Storage/leveldb/000003.log", "companion/p/Default/IndexedDB/x/1.log", "companion/p/Default/Network/Cookies-journal"]) {
      const r = scan({ [path]: "x" });
      expect(r.code, path).toBe(1);
      expect(r.hits.some((h) => h.rule === COOKIE && h.detail.includes("Chrome profile file")), path).toBe(true);
    }
  });
});

describe("S22: no CAPTCHA, proxy, stealth, fingerprint or cookie-store package, no evasion flag", () => {
  const NAMES = ["puppeteer-extra", "puppeteer-extra-plugin-stealth", "playwright-extra", "@extra/recaptcha", "2captcha", "@2captcha/captcha-solver", "anti-captcha", "capsolver", "capsolver-npm", "proxy-chain", "https-proxy-agent", "http-proxy-agent", "socks-proxy-agent", "proxy-agent", "undetected-chromedriver", "fingerprint-generator", "tough-cookie", "set-cookie-parser", "better-sqlite3", "keytar", "got-scraping", "crawlee", "chrome-remote-interface"];
  it("fails for each one imported with import, require or a dynamic import", () => {
    const cases: Array<readonly [string, string, string]> = [];
    for (const n of NAMES) {
      cases.push([`import ${n}`, `import x from "${n}";\nexport default x;`, PKG]);
      cases.push([`require ${n}`, `const x = require("${n}");\nmodule.exports = x;`, PKG]);
      cases.push([`dynamic import ${n}`, `export const x = await import("${n}");`, PKG]);
    }
    expectEach(cases);
  });
  it("fails for another browser-automation library: only playwright-core is allowed (D8)", () => {
    const cases: Array<readonly [string, string, string]> = [];
    for (const n of ["puppeteer", "puppeteer-core", "playwright", "@playwright/test", "selenium-webdriver", "webdriverio", "chromium", "@sparticuz/chromium"]) {
      cases.push([`import ${n}`, `import x from "${n}";\nexport default x;`, ONLY]);
      cases.push([`require ${n}`, `const x = require("${n}");`, ONLY]);
    }
    expectEach(cases);
  });
  it("names a package in a string or an object key too (the word is the finding)", () => {
    expectEach([
      ["stealth word", `export const plugins = ["stealth"];`, TOOLING],
      ["puppeteer-extra string", `export const n = "puppeteer-extra";`, TOOLING],
      ["2captcha service", `export const k = "2captcha";`, TOOLING],
      ["anticaptcha", `export const k = "anticaptcha";`, TOOLING],
      ["capsolver", `export const k = "capsolver";`, TOOLING],
      ["solveCaptcha", `export const f = async (page) => solveCaptcha(page);`, TOOLING],
      ["captcha solver", `export const f = () => captchaSolver;`, TOOLING],
      ["proxy-chain string", `export const n = "proxy-chain";`, TOOLING],
      ["fingerprint spoof", `export const f = () => spoofFingerprint();`, TOOLING],
      ["fingerprint-injector", `export const n = "fingerprint-injector";`, TOOLING],
    ]);
  });
  it("fails for proxy and evasion flags and options", () => {
    expectEach([
      ["--proxy-server flag", `export const args = ["--proxy-server=http://p:8080"];`, TOOLING],
      ["--proxy-server in a template", "export const f = (p) => `--proxy-server=${p}`;", TOOLING],
      ["--proxy-bypass-list", `export const args = ["--proxy-bypass-list=*"];`, TOOLING],
      ["proxy option", `export const o = { proxy: { server: "x" } };`, TOOLING],
      ["HTTPS_PROXY", `export const k = "HTTPS_PROXY";`, TOOLING],
      ["--disable-blink-features", `export const args = ["--disable-blink-features=AutomationControlled"];`, TOOLING],
      ["AutomationControlled", `export const a = "AutomationControlled";`, TOOLING],
      ["--enable-automation", `export const a = "--enable-automation";`, TOOLING],
      ["ignoreDefaultArgs", `export const o = { ignoreDefaultArgs: ["--enable-automation"] };`, TOOLING],
      ["addInitScript", `export const f = (page) => page.addInitScript(() => {});`, TOOLING],
      ["navigator.webdriver", `export const f = () => navigator.webdriver;`, TOOLING],
      ["--user-agent flag", `export const args = ["--user-agent=Mozilla"];`, TOOLING],
      ["userAgent option", `export const o = { userAgent: "Mozilla/5.0" };`, TOOLING],
      ["userAgent shorthand", `const userAgent = "x";\nexport const o = { viewport: null, userAgent };`, TOOLING],
      ["setUserAgent", `export const f = (c) => c.setUserAgent("x");`, TOOLING],
      ["userAgent assignment", `export const f = (o) => { o.userAgent = "x"; };`, TOOLING],
    ]);
  });
  it("fails for flags and options that switch a protection off, install an extension or open a debugging port", () => {
    expectEach([
      ["--disable-web-security", `export const args = ["--disable-web-security"];`, BYPASS],
      ["--no-sandbox", `export const args = ["--no-sandbox"];`, BYPASS],
      ["--disable-setuid-sandbox", `export const args = ["--disable-setuid-sandbox"];`, BYPASS],
      ["chromiumSandbox false", `export const o = { chromiumSandbox: false };`, BYPASS],
      ["--load-extension", `export const args = ["--load-extension=/ext"];`, BYPASS],
      ["--disable-extensions-except", `export const args = ["--disable-extensions-except=/ext"];`, BYPASS],
      ["--disable-site-isolation-trials", `export const args = ["--disable-site-isolation-trials"];`, BYPASS],
      ["--disable-features site isolation", `export const args = ["--disable-features=IsolateOrigins,site-per-process"];`, BYPASS],
      ["--ignore-certificate-errors", `export const args = ["--ignore-certificate-errors"];`, BYPASS],
      ["--allow-insecure-localhost", `export const args = ["--allow-insecure-localhost"];`, BYPASS],
      ["ignoreHTTPSErrors", `export const o = { ignoreHTTPSErrors: true };`, BYPASS],
      ["bypassCSP", `export const o = { bypassCSP: true };`, BYPASS],
      ["NODE_TLS_REJECT_UNAUTHORIZED", `export const k = "NODE_TLS_REJECT_UNAUTHORIZED";`, BYPASS],
      ["rejectUnauthorized false", `export const o = { rejectUnauthorized: false };`, BYPASS],
      ["--remote-debugging-port", `export const args = ["--remote-debugging-port=9222"];`, BYPASS],
      ["connectOverCDP", `export const f = (b) => b.connectOverCDP("x");`, BYPASS],
      ["playwright install", `export const c = "npx playwright install chromium";`, BYPASS],
    ]);
  });
});

describe("S22: no eval and no computed code loading", () => {
  it("fails for eval(, Function(, new Function( and node:vm", () => {
    expectEach([
      ["eval", `export const f = (s) => eval(s);`, EVAL],
      ["window.eval", `export const f = (s) => window.eval(s);`, EVAL],
      ["indirect eval", `export const f = (s) => (0, eval)(s);`, EVAL],
      ["new Function", `export const f = (s) => new Function("a", s);`, EVAL],
      ["Function without new", `export const f = (s) => Function("return " + s)();`, EVAL],
      ["node:vm import", `import vm from "node:vm";\nexport default vm;`, EVAL],
      ["vm require", `const vm = require("vm");\nmodule.exports = vm;`, EVAL],
    ]);
  });
  it("passes for a typeof check, an identifier that only contains the word, and a dynamic import (of a literal name or of a variable that holds a listed package name)", () => {
    const r = scan({
      "companion/src/a.mjs": `export const g = (x) => x instanceof Function || typeof x === "function";\nexport const retrieval = (y) => retrieval(y);\nexport const l = () => import("./other.mjs");\nconst PACKAGE_NAME = "playwright-core";\nexport const lib = (importer = (name) => import(/* @vite-ignore */ name)) => importer(PACKAGE_NAME);`,
    });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22: process.env only by an exact allow-list", () => {
  it("passes for COMPANION_HOME, COMPANION_API_URL, COMPANION_CHROME_PATH, HOME and USERPROFILE, read by name", () => {
    const r = scan({
      "companion/src/env.mjs": [
        `export const a = process.env.COMPANION_HOME;`,
        `export const b = process.env.COMPANION_API_URL ?? "";`,
        `export const c = process.env["COMPANION_CHROME_PATH"];`,
        `export const d = process.env.HOME || process.env.USERPROFILE;`,
        `export const e = process.env?.HOME;`,
        `process.env.COMPANION_HOME = "/x";`,
      ].join("\n"),
      "companion/test/env.test.mjs": `export const a = process.env.COMPANION_HOME;`,
    });
    expect(r.code, r.out).toBe(0);
  });
  it("fails for any other name, the whole object, destructuring, spreading and a computed key", () => {
    expectEach([
      ["LINKEDIN_PASSWORD", `export const p = process.env.LINKEDIN_PASSWORD;`, ENV],
      ["COMPANION_TOKEN", `export const p = process.env.COMPANION_TOKEN;`, ENV],
      ["NODE_ENV", `export const p = process.env.NODE_ENV;`, ENV],
      ["SUPABASE secret", `export const p = process.env["SUPABASE_SERVICE_ROLE_KEY"];`, ENV],
      ["ANTHROPIC_API_KEY", `export const p = process.env.ANTHROPIC_API_KEY;`, ENV],
      ["computed key", `export const p = (k) => process.env[k];`, ENV],
      ["computed template key", "export const p = (k) => process.env[`COMPANION_${k}`];", ENV],
      ["destructuring", `const { HOME } = process.env;\nexport default HOME;`, ENV],
      ["spread", `export const all = { ...process.env };`, ENV],
      ["Object.keys", `export const k = Object.keys(process.env);`, ENV],
      ["process['env']", `export const p = process["env"].SECRET;`, ENV],
      ["env named import", `import { env } from "node:process";\nexport const p = env.HOME;`, ENV],
      ["env from process object", `const { env } = process;\nexport default env;`, ENV],
      ["whole object passed on", `export const o = { env: process.env };`, ENV],
    ]);
  });
  it("does not apply outside companion/ (the product reads its own configuration)", () => {
    const r = scan({ "lib/server/a.ts": `export const k = process.env.SUPABASE_SECRET_KEY;`, "scripts/x.mjs": `export const e = { ...process.env };` });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22: the only host is the API address from the settings, read at run time", () => {
  it("fails for a network call whose target is a string or template literal", () => {
    expectEach([
      ["fetch literal URL", `export const f = () => fetch("https://api.acme.io/x");`, NET],
      ["fetch literal single quote", `export const f = () => fetch('https://api.acme.io/x', { method: "POST" });`, NET],
      ["fetch template literal URL", "export const f = () => fetch(`https://api.acme.io/x`);", NET],
      ["fetch relative literal", `export const f = () => fetch("/api/companion/claim");`, NET],
      ["fetch literal then variable", `export const f = (p) => fetch("https://api.acme.io" + p);`, NET],
      ["globalThis.fetch", `export const f = () => globalThis.fetch("https://api.acme.io/x");`, NET],
      ["window.fetch in a page", `export const f = (page) => page.evaluate(() => window.fetch("/voyager/api/x"));`, NET],
      ["fetch loopback in src", `export const f = () => fetch("http://127.0.0.1:3000/x");`, NET],
      ["fetch localhost in src", "export const f = () => fetch(`http://localhost:3000/x`);", NET],
      ["sendBeacon", `export const f = () => navigator.sendBeacon("https://api.acme.io/b", "x");`, NET],
      ["https.request literal", `import https from "node:https";\nexport const f = () => https.request("https://api.acme.io/x");`, NET],
      ["https.request options", `import https from "node:https";\nexport const f = () => https.request({ hostname: "api.acme.io", path: "/x" });`, NET],
      ["http.get literal", `import http from "node:http";\nexport const f = () => http.get("http://api.acme.io/x");`, NET],
      ["WebSocket literal", `export const f = () => new WebSocket("wss://api.acme.io/ws");`, NET],
      ["EventSource literal", `export const f = () => new EventSource("https://api.acme.io/e");`, NET],
      ["net.connect literal host", `import net from "node:net";\nexport const f = () => net.connect(443, "api.acme.io");`, NET],
      ["tls.connect options", `import tls from "node:tls";\nexport const f = () => tls.connect({ host: "api.acme.io", port: 443 });`, NET],
      ["imported connect", `import { connect } from "node:net";\nexport const f = () => connect(80, "api.acme.io");`, NET],
      ["XMLHttpRequest", `export const f = () => new XMLHttpRequest();`, NET],
    ]);
  });
  it("fails for a literal host anywhere in companion source, in a constant or a message, outside tests", () => {
    expectEach([
      ["constant URL", `export const API = "https://api.acme.io";`, LIT],
      ["constant with port", `export const API = "http://api.acme.io:8080/base";`, LIT],
      ["ws constant", `export const W = "wss://api.acme.io/ws";`, LIT],
      ["partly literal host", "export const u = (s) => `https://api.${s}.com/x`;", LIT],
      ["userinfo URL", `export const API = "https://user:pw@api.acme.io/x";`, LIT],
      ["loopback constant in src", `export const API = "http://127.0.0.1:3000";`, LIT],
      ["localhost constant in src", `export const API = "http://localhost:3000";`, LIT],
      ["a third-party site", `export const DOCS = "https://github.com/acme/companion";`, LIT],
      ["a real host inside a sentence", `export const MSG = "Open https://github.com/acme/companion for help";`, LIT],
      ["a loopback URL that stands alone in a template", "export const API = `http://127.0.0.1:${3000}`;", LIT],
    ]);
  });
  it("passes when the target comes from the settings: a variable, a template that starts with one, new URL(path, base), a concatenation that starts with one", () => {
    const r = scan({
      "companion/src/api.mjs": [
        `export const a = (url) => fetch(url);`,
        "export const b = (apiUrl) => fetch(`${apiUrl}/api/companion/claim`, { method: 'POST' });",
        `export const c = (apiUrl) => fetch(new URL("/api/companion/heartbeat", apiUrl), { method: "POST" });`,
        `export const d = (base) => fetch(base + "/api/companion/result");`,
        "export const e = (host, port) => fetch(`https://${host}:${port}/x`);",
        `export const f = (u) => u.startsWith("https://");`,
        `export const g = "Give the dashboard address, like https://dashboard.example.com";`,
        `export const h = "https://.";`,
        `export const j = "--allow-origin takes an address like http://127.0.0.1:4010 on this computer.";`,
        `export const i = (opts) => fetch(opts.url, { headers: { "User-Agent": "stoolgtm-companion/1" } });`,
      ].join("\n"),
    });
    expect(r.code, r.out).toBe(0);
  });
  it("allows localhost, 127.0.0.1 and [::1] as a call target ONLY under companion/test/; any other literal target still fails there, and a test may hold URLs as data", () => {
    const ok = scan({
      "companion/test/api.test.mjs": [
        "export const a = (port) => fetch(`http://127.0.0.1:${port}/api/x`);",
        `export const b = () => fetch("http://localhost:3000/x");`,
        `export const c = () => fetch("http://[::1]:3000/x");`,
        `export const d = "http://127.0.0.1:3000";`,
        `import net from "node:net";\nexport const e = (port) => net.connect(port, "127.0.0.1");`,
        `import http from "node:http";\nexport const f = (port) => http.request({ host: "127.0.0.1", port });`,
        `export const g = () => new WebSocket("ws://localhost:3000/ws");`,
        // the inputs of the address check are data, not a target; a mock page served by the local mock server posts back to it by a variable origin
        `export const inputs = ["http://192.168.1.5:4010", "http://example.com:4010", "https://www.", "http://user@127.0.0.1:4010"];`,
        "export const page = (s) => `<script>fetch('${s}/send', { method: 'POST' })</script>`;",
      ].join("\n"),
    });
    expect(ok.code, ok.out).toBe(0);
    const r = scan({
      "companion/test/a.test.mjs": `export const a = () => fetch("https://api.acme.io/x");`,
      "companion/test/b.test.mjs": `export const b = fetch("http://api.acme.io:3000");`,
      "companion/test/c.test.mjs": `import https from "node:https";\nexport const c = () => https.request({ hostname: "api.acme.io" });`,
      "companion/testing/d.mjs": `export const d = "http://127.0.0.1:3000";`,
      "companion/src/test/e.mjs": `export const e = () => fetch("http://localhost:3000/x");`,
    });
    expect(r.code).toBe(1);
    expect(rulesOf(r, "companion/test/a.test.mjs")).toContain(NET);
    expect(rulesOf(r, "companion/test/b.test.mjs")).toContain(NET);
    expect(rulesOf(r, "companion/test/c.test.mjs")).toContain(NET);
    expect(rulesOf(r, "companion/testing/d.mjs")).toContain(LIT);
    expect(rulesOf(r, "companion/src/test/e.mjs")).toContain(NET);
  });
  it("does not apply outside companion/ (the product's own code may call the hosts it needs)", () => {
    const r = scan({ "lib/server/a.ts": `export const f = () => fetch("https://api.acme.io/x");\nexport const API = "https://api.acme.io";` });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22 and S14: a LinkedIn host may be named only in the reviewed files of companion/", () => {
  const named = `export const PROFILE_HOST = "www.linkedin.com";\nexport const PROFILE_PREFIX = "${LI.replace("someone", "")}";\nexport const isProfile = (u) => new URL(u).hostname === PROFILE_HOST;`;
  it("passes in selectors.mjs, linkedin-urls.mjs and anything under test/mock-linkedin/", () => {
    const r = scan({
      "companion/src/selectors.mjs": named,
      "companion/src/linkedin-urls.mjs": named,
      "companion/test/mock-linkedin/server.mjs": `${named}\nexport const base = (port) => \`http://127.0.0.1:\${port}\`;`,
      "companion/test/mock-linkedin/pages/profile.mjs": named,
    });
    expect(r.code, r.out).toBe(0);
  });
  it("fails in any other file of companion/, tests (.test.ts too) and .cjs included", () => {
    const files = ["companion/test/protocol.test.ts", "companion/test/browser.test.tsx", "companion/src/browser.mjs", "companion/src/cli.mjs", "companion/src/selectors2.mjs", "companion/src/selectors.js", "companion/src/linkedin-urls.cjs", "companion/src/lib/selectors.mjs", "companion/test/browser.test.mjs", "companion/test/mock-linkedin-extra/x.mjs", "companion/test/mock/selectors.mjs", "companion/src/deep.cjs"];
    const r = scan(Object.fromEntries(files.map((f) => [f, `export const HOST = "linkedin.com";`])));
    expect(r.code).toBe(1);
    for (const f of files) expect(rulesOf(r, f), f).toContain("S14 social hosts only in reviewed modules");
  });
  it("never allows a network call that names LinkedIn, in the reviewed files either", () => {
    const r = scan({
      "companion/src/selectors.mjs": `export const f = () => fetch("${LI}");`,
      "companion/src/linkedin-urls.mjs": "export const f = () => fetch(`" + LI + "`);",
      "companion/test/mock-linkedin/a.mjs": `export const f = () => fetch("${LI}");`,
    });
    expect(r.code).toBe(1);
    for (const f of ["companion/src/selectors.mjs", "companion/src/linkedin-urls.mjs", "companion/test/mock-linkedin/a.mjs"]) {
      expect(rulesOf(r, f), f).toContain("S14 no fetch of a social host");
      expect(rulesOf(r, f), f).toContain(NET);
    }
  });
  it("lets a reviewed file name only LinkedIn as a literal host, not another site", () => {
    const r = scan({ "companion/src/selectors.mjs": `export const ok = "${LI}";\nexport const other = "https://api.acme.io/x";` });
    expect(r.code).toBe(1);
    expect(r.hits.filter((h) => h.rule === LIT).map((h) => h.detail).join(" ")).toContain("api.acme.io");
    expect(r.hits.filter((h) => h.rule === LIT).map((h) => h.detail).join(" ")).not.toContain("linkedin");
  });
});

describe("S22: companion/package.json and its lock file", () => {
  const pkg = (o: Record<string, unknown>): string => JSON.stringify({ name: "stoolgtm-companion", version: "0.1.0", type: "module", ...o });
  it("passes for playwright-core with ordinary packages and an ordinary scripts block", () => {
    const r = scan({
      "companion/package.json": pkg({ dependencies: { "playwright-core": "1.50.0", zod: "4.0.0" }, devDependencies: { vitest: "3.0.0" }, scripts: { start: "node src/cli.mjs run", test: "vitest run" } }),
      "companion/package-lock.json": JSON.stringify({ name: "stoolgtm-companion", lockfileVersion: 3, packages: { "": { name: "stoolgtm-companion" }, "node_modules/playwright-core": { version: "1.50.0" }, "node_modules/zod": { version: "4.0.0" } } }),
    });
    expect(r.code, r.out).toBe(0);
  });
  it("fails for another automation library and for every banned package, in any dependency section", () => {
    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const only = scan({ "companion/package.json": pkg({ [section]: { playwright: "1.50.0", puppeteer: "24.0.0", "@playwright/test": "1.50.0" } }) });
      expect(only.code, section).toBe(1);
      expect(rulesOf(only, "companion/package.json"), section).toContain(ONLY);
      expect(only.out, section).not.toMatch(/\[S21 /);
      for (const name of ["puppeteer-extra", "puppeteer-extra-plugin-stealth", "playwright-extra", "2captcha", "anti-captcha", "capsolver", "proxy-chain", "https-proxy-agent", "socks-proxy-agent", "undetected-chromedriver", "tough-cookie", "better-sqlite3"]) {
        const r = scan({ "companion/package.json": pkg({ [section]: { "playwright-core": "1.50.0", [name]: "1.0.0" } }) });
        expect(r.code, `${section} ${name}`).toBe(1);
        expect(rulesOf(r, "companion/package.json"), `${section} ${name}`).toContain(PKG);
      }
    }
  });
  it("fails for a flag, a proxy, a browser download or a stealth word in a script, and for a package.json that is not JSON", () => {
    for (const [name, scripts] of [
      ["--no-sandbox", { start: "node src/cli.mjs run --no-sandbox" }],
      ["--proxy-server", { start: "node src/cli.mjs run --proxy-server=http://p:1" }],
      ["--disable-web-security", { start: "node src/cli.mjs run --disable-web-security" }],
      ["playwright install", { postinstall: "playwright-core install chromium" }],
      ["npx playwright install", { postinstall: "npx playwright install" }],
    ] as const) {
      const r = scan({ "companion/package.json": pkg({ dependencies: { "playwright-core": "1.50.0" }, scripts }) });
      expect(r.code, name).toBe(1);
      expect(rulesOf(r, "companion/package.json"), name).toEqual(expect.arrayContaining([name === "--proxy-server" ? TOOLING : BYPASS]));
    }
    const bad = scan({ "companion/package.json": "{ not json" });
    expect(bad.code).toBe(1);
    expect(rulesOf(bad, "companion/package.json")).toContain("S22 companion package.json readable");
  });
  it("fails when the lock file installs a banned package, even as a dependency of another one", () => {
    const r = scan({
      "companion/package.json": pkg({ dependencies: { "playwright-core": "1.50.0" } }),
      "companion/package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/playwright-core": {}, "node_modules/some-tool/node_modules/https-proxy-agent": {}, "node_modules/puppeteer-extra-plugin-stealth": {} } }),
    });
    expect(r.code).toBe(1);
    expect(r.hits.filter((h) => h.file === "companion/package-lock.json").map((h) => h.detail).join(" ")).toContain("https-proxy-agent");
    expect(r.hits.filter((h) => h.file === "companion/package-lock.json").map((h) => h.detail).join(" ")).toContain("puppeteer-extra-plugin-stealth");
  });
  it("is not applied to node_modules inside companion/ (the library itself reads storage and cookies)", () => {
    const r = scan({
      "companion/package.json": pkg({ dependencies: { "playwright-core": "1.50.0" } }),
      "companion/node_modules/playwright-core/lib/browserContext.js": `exports.cookies = (c) => c.cookies();\ndocument.cookie = "x=1";\nlocalStorage.clear();\nconst vm = require("vm");`,
      "companion/node_modules/playwright-core/package.json": JSON.stringify({ name: "playwright-core", dependencies: { "https-proxy-agent": "1" } }),
    });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22: comments are ignored, strings are not, and a string cannot hide the code after it", () => {
  it("passes when a comment says what is forbidden", () => {
    const r = scan({
      "companion/src/a.mjs": [
        `// never call context.cookies() or read localStorage; no eval( and no --no-sandbox`,
        `/* storageState, document.cookie, process.env.SECRET, fetch("https://api.acme.io") */`,
        `/**`,
        ` * Never uses puppeteer-extra, 2captcha or a stealth plugin.`,
        ` */`,
        `export const ok = 1; // addCookies( is refused by rule S22`,
      ].join("\n"),
    });
    expect(r.code, r.out).toBe(0);
  });
  it("still sees a forbidden call after a string that contains a comment opener (a glob or a URL)", () => {
    expectEach([
      ["glob then cookies", `const g = "src/**/*.mjs";\nexport const f = (c) => c.cookies();\nconst h = "*/";`, COOKIE],
      ["comment opener in a string then eval", `const a = "/*";\nexport const f = (s) => eval(s);\nconst b = "*/";`, EVAL],
      ["double slash in a string then env", `const a = "x//y";\nexport const p = process.env.SECRET;`, ENV],
      ["template with a comment opener", "const a = `/* ${1} */`;\nexport const f = (c) => c.addCookies([]);", COOKIE],
      ["regex with escaped slashes then eval", `export const re = /^\\/\\//;\nexport const f = (s) => eval(s);`, EVAL],
    ]);
  });
  it("sees a forbidden word inside a string", () => {
    expectEach([
      ["flag in a string", `export const a = "--no-sandbox";`, BYPASS],
      ["cookies call in a template", "export const a = `${x}.cookies()`;", COOKIE],
    ]);
  });
});

describe("S22 is limited to companion/, and an empty or plain companion/ passes", () => {
  it("passes for an empty companion/ folder and for one that holds only plain files", () => {
    const empty = scan({ "lib/a.ts": `export const a = 1;` }, ["companion"]);
    expect(empty.code, empty.out).toBe(0);
    expect(empty.out).toMatch(/Safety scan passed: \d+ files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28\./);
    const emptyDeep = scan({}, ["companion/src", "companion/test/mock-linkedin"]);
    expect(emptyDeep.code, emptyDeep.out).toBe(0);
    const plain = scan({
      "companion/README.md": "Run `pair`, then `run`. Never uses cookies( or storageState; this is a plain note.",
      "companion/.gitignore": "node_modules\n",
      "companion/notes.txt": "localStorage document.cookie process.env.SECRET eval( fetch(\"https://x.io\")",
      "companion/src/cli.mjs": `export const main = (argv) => argv.length;`,
    });
    expect(plain.code, plain.out).toBe(0);
  });
  it("does not apply the rule to the product: lib, app, components and scripts may use these words", () => {
    const r = scan({
      "lib/ui/store.ts": `export const get = () => window.localStorage.getItem("k");`,
      "components/Box.tsx": `export const t = () => document.cookie.includes("theme");`,
      "scripts/tool.mjs": `export const run = (s) => eval(s) && process.env.SECRET;`,
    });
    expect(r.code, r.out).toBe(0);
  });
  it("passes for a realistic companion program", () => {
    const r = scan({
      "companion/package.json": JSON.stringify({ name: "stoolgtm-companion", type: "module", dependencies: { "playwright-core": "1.50.0" } }),
      "companion/src/settings.mjs": [
        `import { homedir } from "node:os";`,
        `import { join } from "node:path";`,
        `// The settings live next to the profile folder, on this computer only.`,
        `export const homeDir = () => process.env.COMPANION_HOME ?? join(process.env.HOME ?? process.env.USERPROFILE ?? homedir(), ".stoolgtm-companion");`,
        `export const apiUrl = () => process.env.COMPANION_API_URL ?? "";`,
        `export const chromePath = () => process.env.COMPANION_CHROME_PATH;`,
      ].join("\n"),
      "companion/src/api.mjs": [
        `export async function post(apiUrl, path, token, body) {`,
        "  const res = await fetch(`${apiUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });",
        `  return res.json();`,
        `}`,
        `export const heartbeat = (apiUrl, token) => post(apiUrl, "/api/companion/heartbeat", token, {});`,
      ].join("\n"),
      "companion/src/browser-playwright.mjs": [
        `import { chromium } from "playwright-core";`,
        `import { join } from "node:path";`,
        `export async function open(home, chromePath, profileUrl) {`,
        `  const context = await chromium.launchPersistentContext(join(home, "profile"), { channel: "chrome", executablePath: chromePath, headless: false, chromiumSandbox: true });`,
        `  const page = context.pages()[0] ?? (await context.newPage());`,
        `  await page.goto(profileUrl);`,
        `  const name = await page.locator("h1").first().innerText();`,
        `  const title = await page.title();`,
        `  return { context, page, name, title };`,
        `}`,
      ].join("\n"),
      "companion/src/linkedin-urls.mjs": `export const isProfileLink = (u) => { try { return new URL(u).hostname.endsWith(".linkedin.com"); } catch { return false; } };`,
      "companion/test/mock-linkedin/server.mjs": `import http from "node:http";\nexport const start = (port) => http.createServer((req, res) => res.end("ok")).listen(port, "127.0.0.1");`,
      "companion/test/browser.test.mjs": "export const url = (port) => `http://127.0.0.1:${port}/in/someone`;\nexport const f = (port) => fetch(`http://localhost:${port}/ping`);",
    });
    expect(clean(r)).toBe("");
  });
});

const IMPORT = "S21 no import of the companion or playwright";
const AUTOMATION = "S21 no browser automation";

/** One scan with one file per case: [name, path, code]; returns the rules each file carries. */
function scanCases(cases: ReadonlyArray<readonly [string, string, string]>, emptyDirs: string[] = []): { r: Result; rules: (path: string) => string[] } {
  const r = scan(Object.fromEntries(cases.map(([, path, code]) => [path, code])), emptyDirs);
  return { r, rules: (path) => rulesOf(r, path) };
}
const rulesFor = (path: string, code: string): string[] => rulesOf(scan({ [path]: code }), path);

describe("S21 widened (review of 2026-12-16): every code file counts, and nothing outside companion/ reaches into it", () => {
  it("fails for an automation package in .cjs, .mts, .cts and .jsx files, in .mjs tests, and in every kind of import", () => {
    const { rules, r } = scanCases([
      ["cjs require", "lib/a1.cjs", `const { chromium } = require("playwright-core");`],
      ["mts import", "lib/a2.mts", `import { chromium } from "playwright-core";\nexport default chromium;`],
      ["cts require", "lib/a3.cts", `const p = require("puppeteer");\nexport = p;`],
      ["jsx import", "components/a4.jsx", `import puppeteer from "puppeteer";\nexport const A = () => puppeteer;`],
      ["a .test.ts file", "lib/a5.test.ts", `import { chromium } from "playwright";\nexport const c = chromium;`],
      ["a .test.mjs file", "lib/a6.test.mjs", `import { chromium } from "playwright-core";\nexport const c = chromium;`],
      ["tests/support .cjs", "tests/support/a7.cjs", `module.exports = require("selenium-webdriver");`],
      ["export from", "lib/a8.ts", `export * from "playwright-core";`],
      ["side-effect import", "lib/a9.ts", `import "puppeteer";`],
      ["type import", "lib/a10.ts", `import type { Page } from "playwright-core";\nexport type P = Page;`],
      ["dynamic import in a test", "lib/a11.test.ts", `export const load = async () => import("playwright-core");`],
      ["a scoped package", "lib/a12.ts", `import { test } from "@playwright/test";\nexport default test;`],
    ]);
    expect(r.code).toBe(1);
    for (const [name, path] of ["cjs require|lib/a1.cjs", "mts import|lib/a2.mts", "cts require|lib/a3.cts", "jsx import|components/a4.jsx", "a .test.ts file|lib/a5.test.ts", "a .test.mjs file|lib/a6.test.mjs", "tests/support .cjs|tests/support/a7.cjs", "export from|lib/a8.ts", "side-effect import|lib/a9.ts", "type import|lib/a10.ts", "dynamic import in a test|lib/a11.test.ts", "a scoped package|lib/a12.ts"].map((x) => x.split("|"))) {
      expect(rules(path), name).toContain(AUTOMATION);
    }
  });
  it("fails for a path that names playwright or reaches into node_modules for a browser library", () => {
    const { rules } = scanCases([
      ["vendor path", "lib/b1.ts", `import shim from "./vendor/playwright-shim";\nexport default shim;`],
      ["node_modules path", "lib/b2.ts", `import x from "../node_modules/puppeteer/lib/index.js";\nexport default x;`],
      ["a path with playwright in a test", "lib/b3.test.ts", `import x from "../../tools/playwright/index.mjs";\nexport default x;`],
    ]);
    for (const p of ["lib/b1.ts", "lib/b2.ts", "lib/b3.test.ts"]) expect(rules(p), p).toContain(IMPORT);
  });
  it("does not mistake example code inside a string, a template or a comment for an import", () => {
    const r = scan({
      "lib/s1.test.ts": [
        "export const fixture = `import { chromium } from \"playwright-core\";\\nconst x = require(\"puppeteer\");`;",
        `export const other = 'import x from "puppeteer"';`,
        `// import y from "playwright" and require("../../companion/src/browser-playwright.mjs")`,
        `/* import z from "playwright-core" */`,
        `export const named = { from: "playwright-core", import: "puppeteer" };`,
      ].join("\n"),
    });
    expect(r.code, r.out).toBe(0);
  });
  it("refuses an import from the companion program in product code, and in a test unless it is api.mjs or linkedin-urls.mjs (any relative or @/ path, any depth)", () => {
    const REFUSED: Array<readonly [string, string, string]> = [
      ["product code, api.mjs", "lib/ui/n1.ts", `import { validateApiUrl } from "../../companion/src/api.mjs";\nexport default validateApiUrl;`],
      ["product code, tsx", "components/n2.tsx", `import { x } from "../companion/src/linkedin-urls.mjs";\nexport default x;`],
      ["product code, alias", "app/x/n3.ts", `import { x } from "@/companion/src/linkedin-urls.mjs";\nexport default x;`],
      ["product code, require in .cjs", "lib/server/n4.cjs", `const a = require("../../companion/src/api.mjs");\nmodule.exports = a;`],
      ["non-.test file in tests/support", "tests/support/n5.ts", `import { x } from "../../companion/src/api.mjs";\nexport default x;`],
      ["the browser adapter", "lib/ui/t1.test.ts", `import { x } from "../../companion/src/browser-playwright.mjs";\nexport default x;`],
      ["inside companion/node_modules", "lib/ui/t2.test.ts", `import x from "../../companion/node_modules/playwright-core/index.mjs";\nexport default x;`],
      ["protocol.mjs", "lib/ui/t3.test.ts", `import { x } from "../../companion/src/protocol.mjs";\nexport default x;`],
      ["cli.mjs", "lib/ui/t4.test.ts", `import { x } from "../../companion/src/cli.mjs";\nexport default x;`],
      ["the folder itself", "lib/ui/t5.test.ts", `import x from "../../companion";\nexport default x;`],
      ["api without the extension", "lib/ui/t6.test.ts", `import { x } from "../../companion/src/api";\nexport default x;`],
      ["capital letters", "lib/ui/t7.test.ts", `import { x } from "../../Companion/src/browser-playwright.mjs";\nexport default x;`],
      ["a path that walks back out", "lib/ui/t8.test.ts", `import { x } from "../../companion/src/api.mjs/../browser-playwright.mjs";\nexport default x;`],
      ["a dynamic import of the adapter", "lib/ui/t9.test.ts", `export const load = async () => import("../../companion/src/browser-playwright.mjs");`],
      ["the alias form of the adapter", "lib/ui/t10.test.ts", `import { x } from "@/companion/src/browser-playwright.mjs";\nexport default x;`],
      ["a mock page module", "tests/security/t11.test.ts", `import { x } from "../../companion/test/mock-linkedin/server.mjs";\nexport default x;`],
      ["api.mjs from a .test.mts file", "lib/ui/t12.test.mts", `import { x } from "../../companion/src/api.mjs";\nexport default x;`],
      ["api.mjs from a .test.js file", "lib/ui/t13.test.js", `import { x } from "../../companion/src/api.mjs";\nexport default x;`],
      ["export from the adapter", "lib/ui/t14.test.ts", `export { x } from "../../companion/src/browser-playwright.mjs";`],
      ["backslashes", "lib/ui/t15.test.ts", "import { x } from \"..\\\\..\\\\companion\\\\src\\\\browser-playwright.mjs\";\nexport default x;"],
      ["an absolute path form", "lib/ui/t16.test.ts", `import { x } from "companion/src/browser-playwright.mjs";\nexport default x;`],
    ];
    const ALLOWED: Array<readonly [string, string, string]> = [
      ["api.mjs from a .test.ts", "lib/ui/a1.test.ts", `import { validateApiUrl } from "../../companion/src/api.mjs";\nexport default validateApiUrl;`],
      ["linkedin-urls.mjs from a .test.tsx", "lib/ui/a2.test.tsx", `import { normalize } from "../../companion/src/linkedin-urls.mjs";\nexport default normalize;`],
      ["api.mjs by the alias", "lib/ui/a3.test.ts", `import { validateApiUrl } from "@/companion/src/api.mjs";\nexport default validateApiUrl;`],
      ["from tests/", "tests/security/a4.test.ts", `import { normalize } from "../../companion/src/linkedin-urls.mjs";\nexport default normalize;`],
      ["a dynamic import", "lib/ui/a5.test.ts", `export const load = async () => import("../../companion/src/api.mjs");`],
      ["a normalised path", "lib/ui/a6.test.ts", `import * as api from "../../companion/src/./api.mjs";\nexport default api;`],
      ["both modules", "lib/ui/a7.test.ts", `import { a } from "../../companion/src/api.mjs";\nimport { b } from "../../companion/src/linkedin-urls.mjs";\nexport default [a, b];`],
      ["a different folder that is called companion", "lib/deep/a/b/a8.test.ts", `import { a } from "../companion/src/cli.mjs";\nexport default a;`],
    ];
    const PRODUCT: Array<readonly [string, string, string]> = [
      ["the product's own routes and modules", "lib/server/p1.ts", `import { a } from "@/app/api/companion/claim/route";\nimport { b } from "./companion-auth";\nimport { c } from "@/lib/server/companion-devices-service";\nimport { d } from "@/lib/contracts/companion";\nexport default [a, b, c, d];`],
      ["a test of those routes", "lib/server/p2.test.ts", `import { POST } from "@/app/api/companion/heartbeat/route";\nexport default POST;`],
      ["the companion's own imports", "companion/src/p3.mjs", `import { a } from "./other.mjs";\nimport { b } from "../test/x.mjs";\nexport default [a, b];`],
    ];
    const { r, rules } = scanCases([...REFUSED, ...ALLOWED, ...PRODUCT]);
    expect(r.code).toBe(1);
    for (const [name, path] of REFUSED) expect(rules(path), name).toContain(IMPORT);
    for (const [name, path] of [...ALLOWED, ...PRODUCT]) expect(rules(path).filter((x) => x.startsWith("S21")), name).toEqual([]);
    // the allowed and product-only files pass the whole scan (the product-only set has no companion/ rule hit either)
    const okOnly = scan(Object.fromEntries([...ALLOWED, ...PRODUCT].map(([, path, code]) => [path, code])));
    expect(okOnly.code, okOnly.out).toBe(0);
  });
  it("keeps the existing policy for scripts/: its code files are skipped by the S21 import and cookie checks (its package.json is not)", () => {
    const skipped = scan({
      "scripts/tool.mjs": `import x from "playwright-core";\nimport y from "../companion/src/browser-playwright.mjs";\ndocument.cookie = "a=b";\nexport default [x, y];`,
    });
    expect(skipped.code, skipped.out).toBe(0);
    const pkg = scan({ "scripts/package.json": JSON.stringify({ name: "x", dependencies: { "playwright-core": "1" } }) });
    expect(pkg.code).toBe(1);
  });
});

describe("S22 (review of 2026-12-16): child_process only as execFile in settings.mjs", () => {
  it("passes for `import { execFile }` (with an alias too) and a destructured require in companion/src/settings.mjs", () => {
    for (const code of [
      `import { execFile } from "node:child_process";\nexport const run = (file, args, cb) => execFile(file, args, { windowsHide: true }, cb);`,
      `import { execFile as run } from "child_process";\nexport const f = (cb) => run("icacls", [], cb);`,
      `const { execFile } = require("node:child_process");\nmodule.exports = (cb) => execFile("x", [], cb);`,
    ]) expect(rulesFor("companion/src/settings.mjs", code), code).toEqual([]);
  });
  it("fails in settings.mjs for anything more than execFile: exec, spawn, fork, the Sync forms, a whole-module import, a dynamic import, a shell", () => {
    for (const code of [
      `import { exec } from "node:child_process";\nexport default exec;`,
      `import { execFile, spawn } from "node:child_process";\nexport default [execFile, spawn];`,
      `import { execFileSync } from "node:child_process";\nexport default execFileSync;`,
      `import { execSync } from "node:child_process";\nexport default execSync;`,
      `import { spawnSync } from "node:child_process";\nexport default spawnSync;`,
      `import { fork } from "node:child_process";\nexport default fork;`,
      `import cp from "node:child_process";\nexport default cp;`,
      `import * as cp from "child_process";\nexport default cp;`,
      `const cp = require("child_process");\nmodule.exports = cp;`,
      `const { exec } = require("node:child_process");\nmodule.exports = exec;`,
      `export const m = await import("node:child_process");`,
      `export const m = process.getBuiltinModule("child_process");`,
    ]) expect(rulesFor("companion/src/settings.mjs", code), code).toContain("S22 child_process only execFile");
    expect(rulesFor("companion/src/settings.mjs", `import { execFile } from "node:child_process";\nexport const f = () => execFile("x", [], { shell: true });`)).toContain("S22 no shell");
  });
  it("fails in every other file of companion/, tests included, even for execFile", () => {
    for (const path of ["companion/src/cli.mjs", "companion/src/loop.mjs", "companion/src/settings2.mjs", "companion/src/tasks/settings.mjs", "companion/test/x.test.mjs", "companion/test/support/kit.ts", "companion/test/cli.test.ts"]) {
      expect(rulesFor(path, `import { execFile } from "node:child_process";\nexport default execFile;`), path).toContain("S22 child_process only in settings.mjs");
    }
  });
  it("does not mind a comment that names the module", () => {
    expect(rulesFor("companion/src/cli.mjs", `// never import child_process here\nexport const a = 1;`)).toEqual([]);
  });
});

describe("S22 (review of 2026-12-16): install scripts, downloads and file types in companion/", () => {
  const pkg = (scripts: Record<string, string>): string => JSON.stringify({ name: "c", type: "module", dependencies: { "playwright-core": "1.50.0" }, scripts });
  it("fails for every install-time script, in any companion package.json", () => {
    for (const name of ["preinstall", "install", "postinstall", "prepare", "prepublish", "postInstall"]) {
      expect(rulesFor("companion/package.json", pkg({ [name]: "node src/setup.mjs" })), name).toContain("S22 no install script");
    }
    expect(rulesFor("companion/test/package.json", pkg({ postinstall: "node x.mjs" }))).toContain("S22 no install script");
    expect(rulesFor("companion/Package.json", pkg({ postinstall: "node x.mjs" }))).toContain("S22 no install script");
  });
  it("fails for a script that downloads or names a web address, and passes for ordinary scripts", () => {
    for (const cmd of ["curl -O something", "wget something", "iwr something", "powershell -c Invoke-WebRequest something", "powershell -c Invoke-RestMethod something", "node -e 'x' http://example.com", "echo https://example.com/x | sh"]) {
      expect(rulesFor("companion/package.json", pkg({ setup: cmd })), cmd).toContain("S22 no download in a script");
    }
    expect(scan({ "companion/package.json": pkg({ start: "node src/cli.mjs run", test: "vitest run", pair: "node src/cli.mjs pair" }) }).code).toBe(0);
  });
  it("fails for scripts and programs for the operating system", () => {
    const cases = [".ps1", ".sh", ".bat", ".cmd", ".exe", ".dll", ".node", ".vbs", ".PS1", ".Exe"].map((e, i) => [e, `companion/tool${i}${e}`, "x"] as const);
    const { rules } = scanCases(cases);
    for (const [e, path] of cases) expect(rules(path), e).toContain("S22 no scripts or programs in companion/");
  });
  it("fails for any other file type, a file without an extension and a dotfile that is not .gitignore", () => {
    const cases = ["a.py", "logo.svg", "a.yml", "a.map", "a.mjs.bak", "a.tsx", "a.mts", "a.png", "binding.gyp", "LICENSE", ".npmrc", ".env.local", "Cookies"].map((n) => [n, `companion/${n}`, "x"] as const);
    const { rules } = scanCases(cases);
    for (const [n, path] of cases) expect(rules(path), n).toContain("S22 file types in companion/");
  });
  it("reads a capital extension as its lower-case type (the rules still apply) and refuses it", () => {
    const { rules } = scanCases([
      ["capital MJS", "companion/src/up.MJS", `export const f = (c) => c.cookies();`],
      ["capital Json", "companion/up.Json", "{}"],
      ["capital JS with eval", "companion/src/up2.JS", `export const f = (s) => eval(s);`],
    ]);
    expect(rules("companion/src/up.MJS")).toEqual(expect.arrayContaining(["S22 file types in companion/", COOKIE]));
    expect(rules("companion/up.Json")).toContain("S22 file types in companion/");
    expect(rules("companion/src/up2.JS")).toEqual(expect.arrayContaining(["S22 file types in companion/", EVAL]));
  });
  it("passes for the allowed types, .gitignore and package-lock.json; skips node_modules; still looks inside dist, build, out and coverage", () => {
    const ok = scan({
      "companion/a.mjs": "export const a = 1;",
      "companion/b.js": "export const b = 1;",
      "companion/c.cjs": "module.exports = 1;",
      "companion/d.ts": "export const d = 1;",
      "companion/e.json": "{}",
      "companion/f.md": "# notes",
      "companion/g.html": "<p>mock</p>",
      "companion/h.css": "p { color: red }",
      "companion/i.txt": "notes",
      "companion/.gitignore": "node_modules\n",
      "companion/package.json": JSON.stringify({ name: "c", dependencies: { "playwright-core": "1.50.0" } }),
      "companion/package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/playwright-core": {} } }),
      "companion/node_modules/x/tool.exe": "x",
      "companion/node_modules/x/run.ps1": "x",
    });
    expect(ok.code, ok.out).toBe(0);
    for (const dir of ["dist", "build", "out", "coverage"]) {
      const r = scan({ [`companion/${dir}/tool.exe`]: "x", [`companion/${dir}/code.mjs`]: `export const f = (c) => c.cookies();` });
      expect(r.hits.map((h) => h.rule), dir).toEqual(expect.arrayContaining(["S22 no scripts or programs in companion/", COOKIE]));
    }
  });
});

describe("S22 (review of 2026-12-16): the page is never scripted or captured", () => {
  it("fails for newCDPSession, .evaluate(, $eval, $$eval, waitForFunction, exposeFunction, .route(, .screenshot(, .content(, evaluateHandle and the bracket forms", () => {
    const P = "S22 no page scripting or capture";
    expectEach([
      ["newCDPSession", `export const f = (c, page) => c.newCDPSession(page);`, P],
      ["page.evaluate", `export const f = (page) => page.evaluate(() => document.title);`, P],
      ["optional chain evaluate", `export const f = (page) => page?.evaluate(() => 1);`, P],
      ["evaluate on a new line", `export const f = (page) => page\n  .evaluate(() => 1);`, P],
      ["locator.evaluate", `export const f = (l) => l.evaluate((e) => e.remove());`, P],
      ["bracket evaluate", `export const f = (page) => page["evaluate"](() => 1);`, P],
      ["$eval", `export const f = (page) => page.$eval("h1", (e) => e.textContent);`, P],
      ["$$eval", `export const f = (page) => page.$$eval("li", (e) => e.length);`, P],
      ["waitForFunction", `export const f = (page) => page.waitForFunction(() => true);`, P],
      ["exposeFunction", `export const f = (page) => page.exposeFunction("x", () => 1);`, P],
      ["exposeBinding", `export const f = (page) => page.exposeBinding("x", () => 1);`, P],
      ["route", `export const f = (page) => page.route("**/*", (r) => r.continue());`, P],
      ["context route", `export const f = (c) => c.route("**/*", (r) => r.abort());`, P],
      ["screenshot", `export const f = (page) => page.screenshot({ path: "x.png" });`, P],
      ["content", `export const f = (page) => page.content();`, P],
      ["evaluateHandle", `export const f = (page) => page.evaluateHandle(() => document);`, P],
      ["bracket content", `export const f = (page) => page["content"]();`, P],
    ]);
  });
  it("does not mind a TypeScript indexed type, a plain identifier or the locator calls the browser port uses", () => {
    const r = scan({
      "companion/src/ok.ts": [
        `export type Route = { route: string };`,
        `export const note = (route: Route["route"], content: string) => route + content;`,
        `export const read = async (page: { locator(s: string): { innerText(): Promise<string> }; title(): Promise<string> }) => (await page.locator("h1").innerText()) + (await page.title());`,
        `export const evaluation = 1;`,
      ].join("\n"),
    });
    expect(r.code, r.out).toBe(0);
  });
});

describe("S22 (review of 2026-12-16): fetch only in api.mjs, the browser launched only in browser-playwright.mjs with the sandbox on", () => {
  it("fails for fetch( anywhere in companion/ except companion/src/api.mjs and companion/test/", () => {
    for (const code of ["export const f = (u) => fetch(u);", "export const f = (u) => globalThis.fetch(u);", "export const f = (d, u) => d.fetch(u);", "export const f = function () { return this.fetch(\"x\"); };"]) {
      expect(rulesFor("companion/src/cli.mjs", code), code).toContain("S22 fetch only in api.mjs");
    }
    for (const path of ["companion/src/loop.mjs", "companion/src/tasks/message.mjs", "companion/src/browser-playwright.mjs"]) {
      expect(rulesFor(path, "export const f = (u) => fetch(u);"), path).toContain("S22 fetch only in api.mjs");
    }
    for (const path of ["companion/src/api.mjs", "companion/test/api.test.mjs", "companion/test/support/fake.ts", "companion/test/mock-linkedin/a.mjs"]) {
      expect(rulesFor(path, "export const f = (u) => fetch(u);"), path).toEqual([]);
    }
    // a reference that is not a call is not a use
    expect(rulesFor("companion/src/cli.mjs", "export const deps = { fetchImpl: globalThis.fetch };\nexport const t = typeof fetch;")).toEqual([]);
  });
  it("fails for a raw network module or call outside companion/test/", () => {
    for (const code of [
      `import http from "node:http";\nexport default http;`,
      `import https from "node:https";\nexport default https;`,
      `import net from "node:net";\nexport default net;`,
      `import tls from "tls";\nexport default tls;`,
      `import dgram from "node:dgram";\nexport default dgram;`,
      `export const f = (u) => new WebSocket(u);`,
      `export const f = (u) => navigator.sendBeacon(u, "x");`,
      `export const f = (u) => new EventSource(u);`,
    ]) {
      expect(rulesFor("companion/src/api.mjs", code), code).toContain("S22 no raw network access");
      expect(rulesFor("companion/test/x.test.mjs", code), `${code} (test)`).not.toContain("S22 no raw network access");
    }
  });
  it("fails for launching the browser anywhere but companion/src/browser-playwright.mjs (tests excepted)", () => {
    for (const code of [
      `export const f = (chromium, d) => chromium.launchPersistentContext(d, { chromiumSandbox: true });`,
      `export const f = (chromium) => chromium.launch({ chromiumSandbox: true });`,
      `export const f = (chromium) => chromium.launchServer();`,
    ]) {
      expect(rulesFor("companion/src/cli.mjs", code), code).toContain("S22 browser launch only in browser-playwright.mjs");
      expect(rulesFor("companion/test/x.test.mjs", code), `${code} (test)`).not.toContain("S22 browser launch only in browser-playwright.mjs");
    }
  });
  it("requires the literal `chromiumSandbox: true` in browser-playwright.mjs when the file exists", () => {
    const launch = (opts: string): string => `import { chromium } from "playwright-core";\nexport const open = (d) => chromium.launchPersistentContext(d, { channel: "chrome", ${opts} });`;
    const FILE = "companion/src/browser-playwright.mjs";
    expect(rulesFor(FILE, launch("chromiumSandbox: true, headless: false"))).toEqual([]);
    expect(rulesFor(FILE, launch(`"chromiumSandbox": true`))).toEqual([]);
    expect(rulesFor(FILE, launch("headless: false"))).toContain("S22 chromiumSandbox true");
    expect(rulesFor(FILE, launch("chromiumSandbox: false"))).toEqual(expect.arrayContaining(["S22 chromiumSandbox true", BYPASS]));
    expect(rulesFor(FILE, launch("chromiumSandbox: someVariable"))).toContain("S22 chromiumSandbox true");
    expect(rulesFor(FILE, `// chromiumSandbox: true\n${launch("headless: false")}`)).toContain("S22 chromiumSandbox true");
    expect(rulesFor(FILE, `export const nothingToLaunch = 1;`)).toContain("S22 chromiumSandbox true");
    // no such file, nothing to require
    expect(scan({ "companion/src/other.mjs": "export const a = 1;" }).code).toBe(0);
  });
});

describe("S22 (review of 2026-12-16): the modules the product's tests import stay pure", () => {
  it("lets api.mjs, linkedin-urls.mjs and protocol.mjs import node: modules and the companion's plain files", () => {
    for (const path of ["companion/src/api.mjs", "companion/src/linkedin-urls.mjs", "companion/src/protocol.mjs"]) {
      expect(rulesFor(path, `import { randomUUID } from "node:crypto";\nimport { A } from "./protocol.mjs";\nimport { B } from "./linkedin-urls.mjs";\nexport default [randomUUID, A, B];`), path).toEqual([]);
    }
  });
  it("fails when one of them imports a package, playwright or a browser file, however it is loaded", () => {
    for (const path of ["companion/src/api.mjs", "companion/src/linkedin-urls.mjs", "companion/src/protocol.mjs"]) {
      for (const code of [
        `import z from "zod";\nexport default z;`,
        `import { chromium } from "playwright-core";\nexport default chromium;`,
        `import b from "./browser-playwright.mjs";\nexport default b;`,
        `import b from "./browser-fake.mjs";\nexport default b;`,
        `export const load = () => import("playwright-core");`,
        `const x = require("playwright-core");\nmodule.exports = x;`,
      ]) expect(rulesFor(path, code), `${path}: ${code}`).toContain("S22 pure companion modules");
    }
    expect(rulesFor("companion/src/cli.mjs", `import b from "./browser-playwright.mjs";\nexport default b;`)).toEqual([]);
  });
});

describe("the real repository", () => {
  it("still passes the whole scan, and the pass line names S21, S22 and S23", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    expect(r.status, out).toBe(0);
    expect(out).toMatch(/Safety scan passed: \d+ files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28\./);
  });
});
