import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Finding } from "../contracts/research";
import { markNameConflict, nameAppearsIn, nameWords } from "./names";
import { factValue, markConflicts, parseEmployeeRange } from "./verify";

describe("name check (AC18)", () => {
  it("drops legal-form words and punctuation", () => {
    expect(nameWords("Pinecrest Logistics Ltd.")).toEqual(["pinecrest", "logistics"]);
  });
  it("a file name matches when every word of it appears in the source (legal form ignored)", () => {
    expect(nameAppearsIn("Northwind Logistics Ltd", "The company is called Northwind Logistics Limited")).toBe(true);
    expect(nameAppearsIn("Pinecrest Logistics Ltd", "The company trades as Pinecrest Freight Group")).toBe(false);
  });
  const named = (claim: string): Finding => ({ id: "n1", claim, field: "company_name", label: "VERIFIED_SOURCE", source_url: "https://x.example/", retrieved_at: "2026-11-25T10:00:00.000Z", snippet: claim });
  it("a different name makes both sides CONFLICTING and adds a 'Name in your file' fact without a source", () => {
    const out = markNameConflict([named("Pinecrest Freight Group")], "Pinecrest Logistics Ltd", () => "mine");
    expect(out.map((f) => f.label)).toEqual(["CONFLICTING", "CONFLICTING"]);
    expect(out[1]).toMatchObject({ id: "mine", field: "company_name" });
    expect(out[1].source_url).toBeUndefined();
  });
  it("the same name leaves the findings untouched", () => {
    const fs = [named("Pinecrest Logistics")];
    expect(markNameConflict(fs, "Pinecrest Logistics Ltd", () => "mine")).toBe(fs);
  });
  it("no company_name fact: nothing to compare", () => {
    expect(markNameConflict([], "Anything Ltd", () => "mine")).toEqual([]);
  });
});

describe("employee counts in claims", () => {
  it.each([
    ["Has 120 employees", 120, 120],
    ["Employs 120 people across 3 depots", 120, 120],
    ["About 1,200 staff", 1200, 1200],
    ["Between 50 and 100 employees", 50, 100],
    ["Team of 50-100 people", 50, 100],
    ["Founded 2009, now 80 colleagues", 80, 80],
    ["Over 1.2k employees worldwide", 1200, 1200],
    ["5K staff", 5000, 5000],
    ["Between 2k and 3k people", 2000, 3000],
  ])("%s", (text, lo, hi) => expect(parseEmployeeRange(text)).toEqual({ lo, hi }));
  it("no number, no guess", () => expect(parseEmployeeRange("A large team")).toBeNull());
  it("a decimal is never read as its integer part", () => expect(parseEmployeeRange("Rated 4.8 stars")).toBeNull());
  it("the conflict value of employee_count ignores other numbers in the claim", () => {
    const f = (claim: string): Finding => ({ id: claim, claim, field: "employee_count", label: "VERIFIED_SOURCE", source_url: "https://x.example/", retrieved_at: "2026-11-25T10:00:00.000Z", snippet: "s" });
    expect(factValue(f("Employs 120 people across 3 depots"))).toBe(factValue(f("Has 120 employees")));
    expect(markConflicts([f("Has 120 employees"), f("Employs 120 people across 3 depots")]).every((x) => x.label === "VERIFIED_SOURCE")).toBe(true);
    expect(markConflicts([f("Has 120 employees"), f("Has 300 employees")]).every((x) => x.label === "CONFLICTING")).toBe(true);
  });
  it("a REGISTRY fact conflicts with a verified page fact", () => {
    const a: Finding = { id: "a", claim: "Has 120 employees", field: "employee_count", label: "VERIFIED_SOURCE", source_url: "https://x.example/", retrieved_at: "2026-11-25T10:00:00.000Z", snippet: "s" };
    const b: Finding = { id: "b", claim: "Has 300 employees", field: "employee_count", label: "REGISTRY" };
    expect(markConflicts([a, b]).map((f) => f.label)).toEqual(["CONFLICTING", "CONFLICTING"]);
  });
});

describe("portability: Deno-safe modules", () => {
  const root = process.cwd();
  const read = (p: string) => readFileSync(path.join(root, p), "utf8");
  it.each(["lib/research/scoring.ts", "lib/research/names.ts", "lib/research/verify.ts", "lib/research/run-executor.ts", "lib/research/pipeline.ts", "lib/ai/queue-extractor.ts"])(
    "%s has relative imports only and no Node built-ins",
    (file) => {
      const imports = [...read(file).matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
      for (const i of imports) {
        expect(i, `${file} imports ${i}`).not.toMatch(/^@\//);
        expect(i, `${file} imports ${i}`).not.toMatch(/^node:/);
      }
      expect(read(file)).not.toMatch(/\bprocess\.env\b|\brequire\(/);
    },
  );
  it("scoring.ts has no network, clock or random calls", () => {
    expect(read("lib/research/scoring.ts")).not.toMatch(/\bfetch\(|Date\.now\(|new Date\(\)|Math\.random|crypto\./);
  });
  it("only the Node file queue touches the file system", () => {
    expect(read("lib/ai/dev-queue-fs.ts")).toContain("node:fs");
    for (const f of ["lib/ai/queue-extractor.ts", "lib/ai/extract.ts", "lib/ai/client.ts", "lib/ai/mock.ts"]) expect(read(f)).not.toContain("node:fs");
  });
});
