/**
 * Fixture tests for safety-scan rule S14 (WS-SEC, CR-008 Phase 1): no page of a social platform is fetched; social hosts are named only in the
 * reviewed modules (lib/research/discovery/**, lib/research/mentions/**, lib/contracts/mentions.ts); the mentions step makes no network call.
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scanFile(path: string, content: string) {
  const dir = mkdtempSync(join(tmpdir(), "scan-cr008-"));
  dirs.push(dir);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const LI = "https://www.linkedin.com/company/acme";
const naming = `export const HOST = "linkedin.com";`;

describe("S14 a: no fetch of a social host, anywhere", () => {
  it("fails for a fetch with a literal social URL in ordinary code, in a test file and in a script", () => {
    for (const path of ["lib/server/x.ts", "lib/research/discovery/x.ts", "lib/research/mentions/x.ts", "app/api/y/route.ts", "scripts/tool.mjs", "tests/security/x.test.ts"]) {
      const r = scanFile(path, `export async function f() { return fetch("${LI}"); }`);
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S14 no fetch of a social host");
    }
  });
  it("fails for each platform host, a template literal, a subdomain and an options argument", () => {
    for (const url of ["https://instagram.com/acme", "https://twitter.com/acme", "https://x.com/acme", "https://www.facebook.com/acme", "https://m.youtube.com/@acme", "https://youtu.be/abc", "https://uk.linkedin.com/company/acme"]) {
      const r = scanFile("lib/server/x.ts", `export const f = () => fetch(\`${url}\`, { method: "GET" });`);
      expect(r.out, url).toContain("S14 no fetch of a social host");
    }
  });
  it("is not fooled by a comment that mentions the rule", () => {
    expect(scanFile("lib/server/x.ts", `// never fetch("${LI}")\nexport const a = 1;`).code).toBe(0);
  });
  it("passes for a fetch of another host", () => {
    expect(scanFile("lib/server/x.ts", `export const f = () => fetch("https://example.com/a");`).code).toBe(0);
  });
});

describe("S14 b: the mentions step makes no network call", () => {
  it("fails for fetch, axios, XMLHttpRequest, WebSocket, sendBeacon and node:https in lib/research/mentions/** and lib/contracts/mentions.ts", () => {
    const calls = [`fetch(u)`, `axios.get(u)`, `new XMLHttpRequest()`, `new WebSocket(u)`, `navigator.sendBeacon(u)`, `import https from "node:https"; https.request(u)`];
    for (const path of ["lib/research/mentions/run.ts", "lib/research/mentions/classify.ts", "lib/contracts/mentions.ts"]) {
      for (const c of calls) {
        const r = scanFile(path, `export const f = (u: string) => { ${c}; };`);
        expect(r.code, `${path} ${c}`).toBe(1);
        expect(r.out, `${path} ${c}`).toContain("S14 mentions code makes no network call");
      }
    }
  });
  it("passes for pure code that receives the search through a parameter and holds hosts as data", () => {
    const src = `export const PLATFORM_HOSTS = { LINKEDIN: ["linkedin.com"], X: ["x.com", "twitter.com"] };\nexport async function collect(search: { search(q: string): Promise<unknown[]> }) { return search.search("acme"); }\nconst fetchedPages = [];`;
    expect(scanFile("lib/research/mentions/run.ts", src).code).toBe(0);
    expect(scanFile("lib/contracts/mentions.ts", src).code).toBe(0);
  });
  it("a test file of the mentions module may use fixtures with social URLs (not a fetch)", () => {
    expect(scanFile("lib/research/mentions/classify.test.ts", `const u = "${LI}";`).code).toBe(0);
  });
});

describe("S14 c: social hosts are named only in the reviewed modules", () => {
  it("passes in the reviewed modules (discovery provider and filter lists, mentions classifier and constants, mentions contract)", () => {
    for (const path of ["lib/research/discovery/filter.ts", "lib/research/discovery/firecrawl-search.ts", "lib/research/mentions/classify.ts", "lib/contracts/mentions.ts"]) {
      expect(scanFile(path, naming).code, path).toBe(0);
    }
  });
  it("fails in any other non-test code file, naming the rule", () => {
    for (const path of ["lib/server/run.ts", "lib/research/fetch/pages.ts", "lib/research/injection.ts", "app/api/x/route.ts", "components/research/Panel.tsx", "scripts/crawl.mjs", "lib/research/mentions-copy/x.ts", "lib/contracts/mentions2.ts"]) {
      const r = scanFile(path, naming);
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S14 social hosts only in reviewed modules");
    }
  });
  it("a test file or a comment may name a host; a lookalike host does not count", () => {
    expect(scanFile("lib/server/x.test.ts", naming).code).toBe(0);
    expect(scanFile("tests/support/x.ts", naming).code).toBe(0);
    expect(scanFile("lib/server/x.ts", `// linkedin.com is not fetched\nexport const a = 1;`).code).toBe(0);
    expect(scanFile("lib/server/x.ts", `export const a = "notlinkedin.com", b = "box.com", c = "max.com", d = "foo.x.company";`).code).toBe(0);
  });
  it("catches x.com and the short hosts when quoted", () => {
    for (const s of [`"x.com"`, `"https://x.com/acme"`, `"www.x.com"`, `"lnkd.in"`, `"fb.com"`, `"youtube-nocookie.com"`]) {
      expect(scanFile("lib/server/x.ts", `export const a = ${s};`).out, s).toContain("S14 social hosts only in reviewed modules");
    }
  });
});
