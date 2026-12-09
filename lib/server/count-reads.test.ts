/**
 * The Supabase halves of the dashboard summary and the AI box counts read a few plain rows and count them in code
 * (not 17 and 23 exact counts, which were erratic on a live check). A stub client stands in for Supabase here: it records every query
 * and answers with the rows given for the table, so the counting and the query count are both checked.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDashboardMethods } from "./dashboard-store";
import { createInsightsMethods } from "./insights-store";

type Rows = Record<string, Record<string, unknown>[]>;

function stubClient(rows: Rows) {
  const queries: { table: string; calls: string[] }[] = [];
  const client = {
    from(table: string) {
      const q = { table, calls: [] as string[] };
      queries.push(q);
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "eq", "in", "is", "gte", "lt", "order"]) {
        chain[name] = (...args: unknown[]) => {
          q.calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(",")})`);
          return chain;
        };
      }
      chain.range = () => Promise.resolve({ data: rows[table] ?? [], error: null });
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, queries };
}

const fetchAll = async <T>(_where: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> => {
  const { data } = await build(0, 999);
  return data ?? [];
};
const fail = (where: string): never => {
  throw new Error(where);
};

describe("dashboard summary counts (Supabase half)", () => {
  it("counts companies per status, open holds and active runs from three plain reads", async () => {
    const { client, queries } = stubClient({
      companies: [{ status: "RESEARCHED" }, { status: "RESEARCHED" }, { status: "ON_HOLD" }, { status: "NOT_A_STATUS" }],
      holds: [{ id: "h1" }],
      research_runs: [{ id: "r1" }, { id: "r2" }],
    });
    const store = createDashboardMethods({ userDb: async () => client, fail, fetchAll });
    const counts = await store.loadDashboardCounts("org-1");
    expect(counts).toEqual({ byStatus: { RESEARCHED: 2, ON_HOLD: 1 }, holdsOpen: 1, researchActive: 2 });
    expect(queries).toHaveLength(3);
    for (const q of queries) expect(q.calls.some((c) => c.startsWith('eq("org_id","org-1")'))).toBe(true);
  });
});

describe("AI box counts (Supabase half)", () => {
  it("counts from six plain reads, every one filtered by the organisation", async () => {
    const windows = { since7d: "2026-12-02T00:00:00.000Z", since30d: "2026-11-09T00:00:00.000Z" };
    const { client, queries } = stubClient({
      companies: [
        { status: "RESEARCHED", created_at: "2026-12-08T10:00:00+00:00" },
        { status: "RESEARCHED", created_at: "2026-11-20T10:00:00+00:00" },
        { status: "IMPORTED", created_at: "2026-10-01T10:00:00+00:00" },
      ],
      research_runs: [{ id: "a", status: "RESEARCHED" }, { id: "b", status: "FAILED" }, { id: "c", status: "NO_EVIDENCE" }],
      holds: [{ id: "h1" }, { id: "h2" }],
      import_jobs: [{ id: "i1" }],
    });
    const store = createInsightsMethods({ userClient: async () => client, fetchAll });
    const counts = await store.insightCounts("org-1", windows);
    expect(queries).toHaveLength(6);
    for (const q of queries) expect(q.calls.some((c) => c.startsWith('eq("org_id","org-1")'))).toBe(true);
    expect(counts.companiesByStatus.RESEARCHED).toBe(2);
    expect(counts.companiesByStatus.IMPORTED).toBe(1);
    expect(counts.companiesByStatus.FAILED).toBe(0); // every status is present, 0 when no company has it
    expect(counts.companiesAdded7d).toBe(1);
    expect(counts.companiesAdded30d).toBe(2);
    expect(counts.holdsOpen).toBe(2);
    expect(counts.importsCompleted30d).toBe(1);
    // the stub answers every research_runs read with the same three rows: 2 finished, 1 failed in the window
    expect(counts.researchFinished30d).toBe(2);
    expect(counts.researchFailed30d).toBe(1);
  });
});
