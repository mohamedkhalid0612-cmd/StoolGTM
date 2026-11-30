/**
 * Fixture tests for the M4b safety-scan change (WS-SEC): S13 (finding snippet cap of 300) exempts exactly one file, the discovery contract,
 * whose raw search-engine snippet may be up to 1000 characters. Any other file keeps the limit. Each case writes one file into a temporary
 * project and runs scripts/safety-scan/scan.mjs there.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scanFile(path: string, content: string) {
  const dir = mkdtempSync(join(tmpdir(), "scan-m4b-"));
  dirs.push(dir);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const RAW = `export const RawSearchResult = z.object({ snippet: z.string().max(1000).default("") });`;

describe("S13 (M4b): the raw discovery snippet is allowed in the discovery contract and nowhere else", () => {
  it("passes in lib/contracts/discovery.ts", () => {
    expect(scanFile("lib/contracts/discovery.ts", RAW).code).toBe(0);
  });
  it("still fails for the same schema in any other file, naming the rule", () => {
    for (const path of ["lib/contracts/evidence.ts", "lib/research/discovery/provider.ts", "lib/server/discovery-service.ts", "lib/contracts/discovery-copy.ts"]) {
      const r = scanFile(path, RAW);
      expect(r.code, path).toBe(1);
      expect(r.out).toContain("S13 finding snippet cap");
    }
  });
  it("still fails for a finding snippet cut or capped above 300 inside the discovery contract file", () => {
    const r = scanFile("lib/contracts/discovery.ts", `const s = snippet.slice(0, 900);`);
    expect(r.code).toBe(1);
    expect(r.out).toContain("S13 finding snippet cap");
  });
});
