/**
 * Fixture tests for the M4 safety-scan changes (WS-SEC): S4 (Claude gets no tools) now also catches assignments, the
 * shorthand property and MCP servers in lib/ai and supabase/functions; S13 keeps the finding snippet at 300 characters
 * in code and in migrations and keeps the provenance rule. Each case writes one file into a temporary project and runs
 * scripts/safety-scan/scan.mjs there. Negative cases must fail naming the rule.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scanFile(path: string, content: string) {
  const dir = mkdtempSync(join(tmpdir(), "scan-m4-"));
  dirs.push(dir);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("S4 (M4): no tools in lib/ai and supabase/functions, whichever way they are passed", () => {
  const bad: [string, string][] = [
    ["property assignment", `const req = {}; req.tools = [];`],
    ["bracket assignment", `const req = {}; req["tools"] = [];`],
    ["shorthand property", `const tools = []; call({ system, tools });`],
    ["shorthand property last", `call({ model, tools })`],
    ["tool_choice key", `call({ tool_choice: { type: "any" } })`],
    ["mcp servers", `call({ mcp_servers: [{ url: "x" }] })`],
    ["quoted key", `call({ "tools": [] })`],
  ];
  for (const [name, code] of bad) {
    for (const dir of ["lib/ai", "supabase/functions/research-company"]) {
      it(`fails in ${dir}: ${name}`, () => {
        const r = scanFile(`${dir}/call.ts`, code);
        expect(r.code, code).toBe(1);
        expect(r.out).toContain("S4 Claude gets no tools");
      });
    }
  }
  it("does not look outside lib/ai and supabase/functions", () => {
    expect(scanFile("lib/other/x.ts", `call({ tools: [] })`).code).toBe(0);
  });
  it("passes for plain requests, for the word in a string or a comment, and for a property that merely ends in tools", () => {
    const ok = `
      // Claude gets no tools and no tool_choice here
      const note = "Claude gets no tools";
      const req = { system: SYSTEM, messages, output_config: { effort: "low" } };
      const hand = { power_tools: 1 };
      call(req);`;
    expect(scanFile("lib/ai/client.ts", ok).code).toBe(0);
  });
});

describe("S13 (M4): finding snippets are capped at 300 characters in code and in migrations", () => {
  it("fails when code cuts a snippet to more than 300 characters", () => {
    for (const body of [`const s = finding.snippet.slice(0, 500);`, `const stored = { snippet: page.slice(0, 400) };`, `snippet = snippet.substring(0, 1000)`]) {
      const r = scanFile("lib/research/verify2.ts", body);
      expect(r.code, body).toBe(1);
      expect(r.out).toContain("S13 finding snippet cap");
    }
  });
  it("fails when SNIPPET_MAX_CHARS is redefined to anything but 300", () => {
    const r = scanFile("lib/contracts/research.ts", `export const SNIPPET_MAX_CHARS = 1000;`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("S13 finding snippet cap");
  });
  it("fails when a schema lets a snippet exceed 300 characters", () => {
    const r = scanFile("lib/contracts/x.ts", `const S = z.object({ snippet: z.string().max(2000) });`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("S13");
  });
  it("passes for a 300 character cut, the real constant and a shorter schema", () => {
    expect(scanFile("lib/research/v.ts", `const s = snippet.slice(0, 300); export const SNIPPET_MAX_CHARS = 300; const S = { snippet: z.string().max(300) };`).code).toBe(0);
  });
  it("fails when a migration allows a longer snippet or drops the provenance rule without re-adding it", () => {
    const longer = scanFile("supabase/migrations/20261127999999_x.sql", `alter table public.findings add constraint findings_snippet_len check (snippet is null or length(snippet) <= 5000);`);
    expect(longer.code).toBe(1);
    expect(longer.out).toContain("S13 finding snippet cap");
    const drop = scanFile("supabase/migrations/20261127999999_x.sql", `alter table public.findings drop constraint verified_has_provenance;`);
    expect(drop.code).toBe(1);
    expect(drop.out).toContain("S13 verified findings need provenance");
    const retype = scanFile("supabase/migrations/20261127999999_x.sql", `alter table public.findings alter column snippet type text;`);
    expect(retype.code).toBe(1);
  });
  it("passes for a migration that keeps the 300 limit, or replaces the provenance rule in the same file", () => {
    expect(scanFile("supabase/migrations/20261127999999_x.sql", `-- length(snippet) <= 5000 is only a comment\nalter table public.findings add constraint c check (length(snippet) <= 300);`).code).toBe(0);
    expect(scanFile("supabase/migrations/20261127999999_x.sql", `alter table public.findings drop constraint verified_has_provenance;\nalter table public.findings add constraint verified_has_provenance check (label <> 'VERIFIED_SOURCE' or snippet is not null);`).code).toBe(0);
  });
});
