/**
 * Fixture tests for the M3 safety-scan rules (WS-SEC): S2 (Firecrawl basic proxy, /scrape only), S4 (Claude gets no
 * tools, including Edge Functions) and S12 (run-log writers never name page text). Each case writes one code file
 * into a temporary project and runs scripts/safety-scan/scan.mjs there. Negative cases must fail naming the rule.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scanFile(path: string, content: string) {
  const dir = mkdtempSync(join(tmpdir(), "scan-m3-"));
  dirs.push(dir);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("S2: Firecrawl proxy is always basic", () => {
  it("fails on a stealth, enhanced or auto proxy, also as a quoted JSON key", () => {
    for (const body of [`const b = { proxy: "stealth" };`, `const b = { "proxy": "auto" };`, "const b = { proxy: 'enhanced' };", "opts.proxy = `auto`;"]) {
      const r = scanFile("supabase/functions/research-company/index.ts", body);
      expect(r.code, body).toBe(1);
      expect(r.out).toContain("S2 Firecrawl basic proxy only");
    }
  });
  it("passes for the basic proxy and ignores a comment that names the forbidden value", () => {
    expect(scanFile("lib/research/fetch/f.ts", `// never proxy: "stealth"\nconst b = { proxy: "basic" };`).code).toBe(0);
  });
});

describe("S2: Firecrawl /scrape only (no /crawl, /map, /search, /extract)", () => {
  const cases: [string, string][] = [
    ["versioned url", `const u = "https://api.firecrawl.dev/v2/crawl"; // firecrawl`],
    ["unversioned url", `const u = "https://api.firecrawl.dev/map"; // firecrawl`],
    ["path literal", `const firecrawl = base; const p = "/search";`],
    ["template path", "const firecrawl = 1; fetch(`${FIRECRAWL_BASE}/v2/search`);"],
    ["sdk call", `const firecrawl = new App(); await firecrawl.crawlUrl("x");`],
  ];
  for (const [name, code] of cases) {
    it(`fails: ${name}`, () => {
      const r = scanFile("supabase/functions/research-company/fc.ts", code);
      expect(r.code).toBe(1);
      expect(r.out).toContain("S2 Firecrawl /scrape only");
    });
  }
  it("passes for /scrape and for a comment that mentions /crawl", () => {
    expect(scanFile("lib/research/fetch/f.ts", `// not /v2/crawl\nconst u = "https://api.firecrawl.dev/v2/scrape";`).code).toBe(0);
  });
  it("ignores /search in a file that does not mention Firecrawl", () => {
    expect(scanFile("lib/other.ts", `const p = "/search";`).code).toBe(0);
  });
});

describe("S4: Claude gets no tools (library and Edge Functions)", () => {
  it("fails on tools or tool_choice in supabase/functions", () => {
    expect(scanFile("supabase/functions/research-company/ai.ts", `call({ tools: [] });`).out).toContain("S4");
    expect(scanFile("supabase/functions/research-company/ai.ts", `call({ "tools": x });`).code).toBe(1);
    expect(scanFile("supabase/functions/research-company/ai.ts", `call({ tool_choice: "auto" });`).code).toBe(1);
  });
  it("fails on an Anthropic server tool type", () => {
    const r = scanFile("supabase/functions/research-company/ai.ts", `const t = { type: "web_search_20250305", name: "web_search" };`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Anthropic tool type");
  });
  it("passes for a plain call and for a comment that says no tools", () => {
    expect(scanFile("supabase/functions/research-company/ai.ts", `// Claude gets tools: none\ncall({ system: "x" });`).code).toBe(0);
  });
});

describe("S12: run-log writers never name page text", () => {
  it("fails when appendLog is given page content under a forbidden key", () => {
    for (const arg of [`{ event: "x", details: { markdown } }`, `{ event: "x", details: { body: page.body } }`, `{ event: "x", details: { text: t } }`, `{ event: "x", details: { snippet: s } }`]) {
      const r = scanFile("lib/research/run-executor.ts", `await store.appendLog(runId, ${arg});`);
      expect(r.code, arg).toBe(1);
      expect(r.out).toContain("S12");
    }
  });
  it("fails when a field of the page object is read inside the call", () => {
    expect(scanFile("lib/research/run-executor.ts", `await store.appendLog(id, { event: "page_read", details: { preview: page.markdown.slice(0, 80) } });`).code).toBe(1);
  });
  it("also checks the server store's appendRunLog", () => {
    expect(scanFile("lib/server/run-store.ts", `await store.appendRunLog(orgId, runId, { event: "x", details: { html } });`).code).toBe(1);
  });
  it("fails for a direct insert into run_log_entries", () => {
    const r = scanFile("supabase/functions/research-company/store.ts", `await sb.from("run_log_entries").insert({ run_id, org_id, event, details: { content } });`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("S12");
  });
  it("passes for counts, hosts and reasons, and for words inside strings or comments", () => {
    const ok = `
      // never log markdown or html here
      await store.appendLog(runId, { event: "page_read", url, http_status: 200, details: { pages: n, note: "no text is kept: body and html stay out" } });
      await sb.from("run_log_entries").insert({ run_id, org_id, event: e.event, url: e.url, details: e.details ?? {} });`;
    expect(scanFile("lib/research/run-executor.ts", ok).code).toBe(0);
  });
  it("does not look at test files", () => {
    expect(scanFile("lib/research/x.test.ts", `store.appendLog(id, { details: { text } });`).code).toBe(0);
  });
});
