/**
 * The Edge Function store (Deno code, run here under Node with a fake supabase-js client): claimRun fills `icp.input` and
 * `company.employees`, saveFindings keeps finding ids and replaces older findings, saveScore keeps one score per company.
 * Edge Functions are excluded from vitest, so this test imports the store from lib/research.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseRunStore } from "../../supabase/functions/research-company/store";
import type { ScoringOutcome } from "../contracts/evidence";
import type { Finding } from "../contracts/research";

interface Call {
  table: string;
  op: string;
  payload?: unknown;
  filters: [string, ...unknown[]][];
}

/** Chainable fake of the PostgREST builder. `answer(call)` gives the result of the awaited call. */
function fakeDb(answer: (c: Call) => { data?: unknown; error?: unknown }) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      const b: Record<string, unknown> = {};
      const chain = (name: string) => (...args: unknown[]) => {
        if (["select", "insert", "update", "upsert", "delete"].includes(name)) {
          if (!(name === "select" && call.op !== "select")) call.op = name;
          if (name !== "select") call.payload = args[0];
          if (name === "select" && call.op === "insert") call.filters.push(["returning", ...args]);
        } else call.filters.push([name, ...args]);
        return b;
      };
      for (const n of ["select", "insert", "update", "upsert", "delete", "eq", "neq", "or", "is", "order", "limit", "maybeSingle"]) b[n] = chain(n);
      b.then = (resolve: (v: unknown) => void) => {
        calls.push(call);
        const r = answer(call);
        resolve({ data: r.data ?? null, error: r.error ?? null });
      };
      return b;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

const RUN = { id: "run-1", org_id: "org-1", company_id: "co-1", status: "QUEUED", attempts: 0, cancel_requested: false };
const verified = (over: Partial<Finding> = {}): Finding => ({
  id: "11111111-1111-4111-8111-111111111111",
  claim: "Has 120 employees",
  field: "employee_count",
  label: "VERIFIED_SOURCE",
  source_url: "https://northwind.example/about",
  retrieved_at: "2026-11-25T10:00:00.000Z",
  snippet: "x".repeat(400),
  ...over,
});

describe("edge store: M4", () => {
  it("claimRun returns the full ICP input and the user-supplied employee count", async () => {
    const { db } = fakeDb((c) => {
      if (c.table === "research_runs" && c.op === "select" && c.filters.some((f) => f[0] === "maybeSingle")) return { data: RUN };
      if (c.table === "research_runs" && c.op === "update") return { data: [{ id: "run-1" }] };
      if (c.table === "companies" && c.filters.some((f) => f[0] === "maybeSingle") && c.op === "select") {
        return { data: { id: "co-1", name: "Northwind", domain_normalized: "northwind.example", country: "GB", icp_version: 1, employees: 120, status: "QUEUED" } };
      }
      if (c.table === "organizations") return { data: { caps: {} } };
      if (c.table === "icp_versions") {
        return {
          data: [
            {
              version: 1,
              freshness_months: 12,
              criteria: { industries: ["Logistics"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring", "bogus"], exclusions: ["gambling"] },
            },
          ],
        };
      }
      return { data: [] };
    });
    const claimed = await createSupabaseRunStore(db).claimRun("run-1");
    expect(claimed?.company.employees).toBe(120);
    expect(claimed?.icp.input).toEqual({ industries: ["Logistics"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring"], exclusions: ["gambling"], freshness_months: 12 });
  });

  it("claimRun leaves `icp.input` out when the stored rules are incomplete (the run is researched but not scored)", async () => {
    const { db } = fakeDb((c) => {
      if (c.table === "research_runs" && c.op === "select") return { data: RUN };
      if (c.table === "research_runs" && c.op === "update") return { data: [{ id: "run-1" }] };
      if (c.table === "companies" && c.op === "select" && c.filters.some((f) => f[0] === "maybeSingle")) {
        return { data: { id: "co-1", name: "N", domain_normalized: "n.example", country: "GB", icp_version: null, employees: null, status: "QUEUED" } };
      }
      if (c.table === "organizations") return { data: { caps: {} } };
      if (c.table === "icp_versions") return { data: [{ version: 1, freshness_months: 12, criteria: {} }] };
      return { data: [] };
    });
    const claimed = await createSupabaseRunStore(db).claimRun("run-1");
    expect(claimed?.icp.input).toBeUndefined();
    expect(claimed?.company.employees).toBeNull();
  });

  it("saveFindings upserts this run's rows with their ids and a snippet of at most 300 characters, then deletes older findings of the company", async () => {
    const { db, calls } = fakeDb((c) => (c.table === "research_runs" ? { data: RUN } : {}));
    await createSupabaseRunStore(db).saveFindings!("run-1", [verified()], false);
    const up = calls.find((c) => c.table === "findings" && c.op === "upsert")!;
    const rows = up.payload as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ id: "11111111-1111-4111-8111-111111111111", org_id: "org-1", company_id: "co-1", run_id: "run-1", label: "VERIFIED_SOURCE" });
    expect((rows[0].snippet as string).length).toBe(300);
    const del = calls.find((c) => c.table === "findings" && c.op === "delete")!;
    expect(del.filters).toEqual(expect.arrayContaining([["eq", "company_id", "co-1"], ["eq", "org_id", "org-1"]]));
    expect(del.filters.find((f) => f[0] === "or")?.[1]).toBe("run_id.is.null,run_id.neq.run-1");
    expect(calls.indexOf(up)).toBeLessThan(calls.indexOf(del)); // new facts first: a failure half-way never loses them
  });

  it("saveFindings with no findings only clears the company's older findings", async () => {
    const { db, calls } = fakeDb((c) => (c.table === "research_runs" ? { data: RUN } : {}));
    await createSupabaseRunStore(db).saveFindings!("run-1", [], false);
    expect(calls.some((c) => c.op === "upsert")).toBe(false);
    expect(calls.some((c) => c.table === "findings" && c.op === "delete")).toBe(true);
  });

  it("saveFindings throws a plain code, not the database message, when the write fails", async () => {
    const { db } = fakeDb((c) => (c.table === "research_runs" ? { data: RUN } : c.op === "upsert" ? { error: { message: "secret detail" } } : {}));
    await expect(createSupabaseRunStore(db).saveFindings!("run-1", [verified()], false)).rejects.toThrow("DB_WRITE_FAILED");
  });

  const scored: ScoringOutcome = {
    status: "SCORED",
    score: { company_id: "co-1", icp_version: 1, criteria: [{ id: "C1_industry", result: "MET", fact_ids: ["f1"], explanation: "ok.", basis: "VERIFIED_SOURCE" }], summary: { met: 1, not_met: 0, unknown: 0 } },
    reason: null,
    usable_facts: 2,
    findings: [],
  };

  it("saveScore inserts the new score for the company, then removes the older ones", async () => {
    const { db, calls } = fakeDb((c) => (c.table === "research_runs" ? { data: RUN } : c.table === "scores" && c.op === "insert" ? { data: [{ id: "score-new" }] } : {}));
    await createSupabaseRunStore(db).saveScore!("run-1", scored);
    const ins = calls.find((c) => c.table === "scores" && c.op === "insert")!;
    expect(ins.payload).toMatchObject({ org_id: "org-1", company_id: "co-1", icp_version: 1, summary: { met: 1, not_met: 0, unknown: 0 } });
    const del = calls.find((c) => c.table === "scores" && c.op === "delete")!;
    expect(del.filters).toEqual(expect.arrayContaining([["eq", "company_id", "co-1"], ["eq", "org_id", "org-1"], ["neq", "id", "score-new"]]));
  });

  it("saveScore for NO_EVIDENCE or NEEDS_RESOLUTION writes no score row and clears the company's older score", async () => {
    const { db, calls } = fakeDb((c) => (c.table === "research_runs" ? { data: RUN } : {}));
    await createSupabaseRunStore(db).saveScore!("run-1", { status: "NO_EVIDENCE", score: null, reason: "x", usable_facts: 0, findings: [] });
    expect(calls.some((c) => c.table === "scores" && c.op === "insert")).toBe(false);
    const del = calls.find((c) => c.table === "scores" && c.op === "delete")!;
    expect(del.filters.some((f) => f[0] === "neq")).toBe(false);
  });
});
