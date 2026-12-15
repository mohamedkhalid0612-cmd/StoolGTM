/**
 * Fixture tests for safety-scan rule S21 (CR-015, WS-SEC): no LinkedIn automation. The outreach workspace records what a person did; the product never drives
 * a browser and never writes a session cookie. The third guard, no network call that names LinkedIn, is rule S14a (tests/security/safety-scan-cr008.test.ts); the
 * last cases here prove it still holds for the new outreach files and that the one reviewed module (the "Open on LinkedIn" link builder) is allowed.
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];
const LI = "https://www.linkedin.com/company/x";

function scanFiles(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "scan-cr015-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("S21 (CR-015): no browser automation", () => {
  it("fails when package.json lists a browser-automation package, in any dependency section", () => {
    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const name of ["puppeteer", "puppeteer-core", "playwright", "@playwright/test", "selenium-webdriver", "webdriverio", "chromium", "@sparticuz/chromium"]) {
        const r = scanFiles({ "package.json": JSON.stringify({ name: "x", [section]: { [name]: "1.0.0" } }) });
        expect(r.code, `${section} ${name}`).toBe(1);
        expect(r.out, `${section} ${name}`).toContain("S21 no browser automation");
      }
    }
  });
  it("fails when product code imports one, with import, require or a dynamic import", () => {
    for (const code of [
      `import puppeteer from "puppeteer";`,
      `const { chromium } = require("playwright");`,
      `const p = await import("puppeteer-core");`,
      `import { test } from "@playwright/test";`,
      `import { Builder } from "selenium-webdriver/chrome";`,
    ]) {
      for (const path of ["lib/server/outreach-service.ts", "app/api/outreach/route.ts", "components/outreach/Page.tsx", "supabase/functions/x/index.ts"]) {
        const r = scanFiles({ [path]: code });
        expect(r.code, `${path} ${code}`).toBe(1);
        expect(r.out, `${path} ${code}`).toContain("S21 no browser automation");
      }
    }
  });
  it("passes for ordinary dependencies and for imports that only look alike", () => {
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "x", dependencies: { next: "16.0.0", zod: "4.0.0" } }),
      "lib/server/a.ts": `import { z } from "zod";\nimport next from "next";\nexport const chromiumNote = "a word in a string, not an import";`,
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("S21");
  });
});

describe("S21 (CR-015): no cookie writing", () => {
  it("fails for code that assigns document.cookie, in any product folder", () => {
    for (const path of ["components/outreach/Box.tsx", "lib/ui/session.ts", "app/(app)/outreach/page.tsx"]) {
      for (const code of [`document.cookie = "li_at=abc";`, `document . cookie = name + "=" + v;`, `document.cookie="x=1";`]) {
        const r = scanFiles({ [path]: code });
        expect(r.code, `${path} ${code}`).toBe(1);
        expect(r.out, `${path} ${code}`).toContain("S21 no cookie writing");
      }
    }
  });
  it("passes for reading a cookie, a comparison and a comment that names it", () => {
    const r = scanFiles({
      "components/outreach/Box.tsx": `// never write document.cookie = "x"\nexport const has = () => document.cookie.includes("theme");\nexport const same = (a: string) => document.cookie == a;`,
    });
    expect(r.code, r.out).toBe(0);
  });
});

describe("LinkedIn stays a plain link (S14 with the reviewed outreach module)", () => {
  it("allows the link builder module and a screen that calls it, but not a screen that hard-codes the host", () => {
    const builder = `export const linkedinCompanySearchUrl = (n: string) => \`https://www.linkedin.com/search/results/companies/?keywords=\${encodeURIComponent(n)}\`;`;
    const ok = scanFiles({
      "lib/contracts/outreach.ts": builder,
      "components/outreach/OpenOnLinkedIn.tsx": `import { linkedinCompanySearchUrl } from "@/lib/contracts";\nexport const L = ({ n }: { n: string }) => <a href={linkedinCompanySearchUrl(n)} target="_blank" rel="noopener noreferrer">Open on LinkedIn</a>;`,
    });
    expect(ok.code, ok.out).toBe(0);
    const bad = scanFiles({ "components/outreach/OpenOnLinkedIn.tsx": `export const L = () => <a href="https://www.linkedin.com/company/x">x</a>;` });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("S14 social hosts only in reviewed modules");
  });
  it("fails for a server file that fetches LinkedIn, in the outreach service and its routes too", () => {
    for (const path of ["lib/server/outreach-service.ts", "app/api/outreach/route.ts", "lib/server/outreach-store.ts"]) {
      const r = scanFiles({ [path]: `export const go = () => fetch("${LI}");` });
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S14 no fetch of a social host");
    }
  });
  it("a route named sent is not a send route (S18a), and the scan names S21 in its pass line", () => {
    const r = scanFiles({ "app/api/drafts/[id]/sent/route.ts": `export async function POST() { return Response.json({ ok: true }); }` });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("S21");
  });
});
