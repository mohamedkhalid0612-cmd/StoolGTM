/**
 * CR-015 phase C: the Supabase half of the campaign store (lib/server/campaign-store.ts), run against a recording stand-in for the query builder. Offline. It proves what the
 * in-memory half cannot: every query is filtered by the organization, a list that can pass PostgREST's 1,000-row page is read page by page, a list of ids is cut into pieces of
 * at most 100, and a database refusal (23505 unique, 23514 guard) becomes the plain result the service expects. The SQL itself is reviewed in
 * tests/security/sql-policies-cr015-campaigns.test.ts and runs live only after the owner applies the migrations.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { createCampaignMethods } from "./campaign-store";

type Call = [string, unknown[]];
interface Answer {
  data?: unknown;
  error?: { code?: string; message?: string } | null;
  count?: number | null;
}

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CAMPAIGN = "cccccccc-0000-4000-8000-000000000001";
const PAGE = 1000;

/** A stand-in for `db()`: every `from(table)` chain is recorded and answered by `respond(table, calls)`. */
function stand(respond: (table: string, calls: Call[]) => Answer) {
  const log: { table: string; calls: Call[] }[] = [];
  const db = {
    from(table: string) {
      const calls: Call[] = [];
      log.push({ table, calls });
      const builder: Record<string, unknown> = {};
      const proxy: unknown = new Proxy(builder, {
        get(_t, prop: string) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
              const a = respond(table, calls);
              return Promise.resolve({ data: a.data ?? null, error: a.error ?? null, count: a.count ?? null }).then(resolve, reject);
            };
          }
          return (...args: unknown[]) => {
            calls.push([prop, args]);
            return proxy;
          };
        },
      });
      return proxy;
    },
  };
  return { db: () => db as unknown as SupabaseClient, log };
}

const fail = (where: string, error: { code?: string } | null): never => {
  throw new Error(`fail:${where}:${error?.code ?? "unknown"}`);
};

/** The same loop as supabase-store.ts `fetchAll`: 1,000 rows a page, stop at a short page. */
async function fetchAll<T>(where: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) fail(where, error);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

const methods = (respond: (table: string, calls: Call[]) => Answer) => {
  const s = stand(respond);
  return { store: createCampaignMethods({ db: s.db, fail, fetchAll }), log: s.log };
};

const named = (calls: Call[], name: string) => calls.filter(([n]) => n === name);
const eqOrg = (calls: Call[]) => named(calls, "eq").some(([, a]) => a[0] === "org_id" && a[1] === ORG);
const rangeOf = (calls: Call[]): [number, number] => {
  const r = named(calls, "range")[0]?.[1] as [number, number] | undefined;
  return r ? [r[0], r[1]] : [0, 0];
};
const uuid = (n: number, prefix = "0a0a0a0a") => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Rows for a table, served page by page the way PostgREST does (at most 1,000 a request). */
const paged = (rows: Record<string, unknown>[]) => (_table: string, calls: Call[]): Answer => {
  const [from, to] = rangeOf(calls);
  return { data: rows.slice(from, Math.min(to + 1, from + PAGE)) };
};

describe("campaign store (Supabase half): reads", () => {
  it("members of a campaign: every page is read (2,500 rows: three requests), in a stable order, filtered by organization, current members only", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: uuid(i, "0e0e0e0e"), campaign_id: CAMPAIGN, company_id: uuid(i), added_at: "2026-12-15T10:00:00Z" }));
    const { store, log } = methods(paged(rows));
    const members = await store.listCampaignMembers(ORG, [CAMPAIGN]);
    expect(members).toHaveLength(2500);
    expect(members[2499]).toEqual({ campaign_id: CAMPAIGN, company_id: uuid(2499), added_at: "2026-12-15T10:00:00Z" }); // no user id
    expect(log).toHaveLength(3);
    for (const q of log) {
      expect(q.table).toBe("campaign_companies");
      expect(eqOrg(q.calls)).toBe(true);
      expect(named(q.calls, "is")[0]?.[1]).toEqual(["removed_at", null]);
      expect(named(q.calls, "order")[0]?.[1]).toEqual(["id", { ascending: true }]);
    }
    expect(log.map((q) => rangeOf(q.calls))).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("sent messages of campaigns and drafts of companies are paged too, and read only the columns they need", async () => {
    const messages = Array.from({ length: 1200 }, (_, i) => ({ id: uuid(i, "0b0b0b0b"), campaign_id: CAMPAIGN, company_id: uuid(i), outcome: i % 2 ? "REPLIED" : "bogus", follow_up_on: null, sent_on: "2026-12-14", created_at: "2026-12-14T10:00:00Z" }));
    const a = methods(paged(messages));
    const got = await a.store.listCampaignMessages(ORG, [CAMPAIGN]);
    expect(got).toHaveLength(1200);
    expect(got[0].outcome).toBeNull(); // an outcome outside the list is dropped, never invented
    expect(got[1].outcome).toBe("REPLIED");
    expect(a.log).toHaveLength(2);
    expect(a.log.every((q) => q.table === "outreach_messages" && eqOrg(q.calls))).toBe(true);
    expect(String(named(a.log[0].calls, "select")[0]?.[1][0])).not.toMatch(/segments|subject|sent_by|outcome_by/);

    const drafts = Array.from({ length: 2100 }, (_, i) => ({ id: uuid(i, "0d0d0d0d"), company_id: uuid(i % 50), state: "APPROVED", version: 1 }));
    const b = methods(paged(drafts));
    expect(await b.store.listCompanyDraftStates(ORG, [uuid(1)])).toHaveLength(2100);
    expect(b.log).toHaveLength(3);
    for (const q of b.log) {
      expect(q.table).toBe("drafts");
      expect(eqOrg(q.calls)).toBe(true);
      expect(String(named(q.calls, "select")[0]?.[1][0])).not.toMatch(/segments|subject/); // the text of a draft is never read for a campaign
    }
  });

  it("a list of ids is cut into pieces of at most 100 (the address of the request stays short), each piece filtered by organization", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => uuid(i));
    for (const [name, table, run] of [
      ["listCampaignMembers", "campaign_companies", (s: ReturnType<typeof methods>["store"]) => s.listCampaignMembers(ORG, ids)],
      ["listCampaignMessages", "outreach_messages", (s: ReturnType<typeof methods>["store"]) => s.listCampaignMessages(ORG, ids)],
      ["getCampaigns", "campaigns", (s: ReturnType<typeof methods>["store"]) => s.getCampaigns(ORG, ids)],
      ["getCampaignMemberIds", "campaign_companies", (s: ReturnType<typeof methods>["store"]) => s.getCampaignMemberIds(ORG, CAMPAIGN, ids)],
      ["getActiveCampaignIds", "campaign_companies", (s: ReturnType<typeof methods>["store"]) => s.getActiveCampaignIds(ORG, ids)],
      ["listCompanyDraftStates", "drafts", (s: ReturnType<typeof methods>["store"]) => s.listCompanyDraftStates(ORG, ids)],
      ["getCampaignCompanyInfos", "companies", (s: ReturnType<typeof methods>["store"]) => s.getCampaignCompanyInfos(ORG, ids)],
    ] as const) {
      const { store, log } = methods(() => ({ data: [] }));
      await run(store);
      expect(log.map((q) => named(q.calls, "in")[0]?.[1][1] as string[]).map((a) => a.length), name).toEqual([100, 100, 50]);
      expect(log.every((q) => q.table === table && eqOrg(q.calls)), name).toBe(true);
    }
  });

  it("an empty list of ids asks the database nothing", async () => {
    const { store, log } = methods(() => ({ data: [] }));
    expect(await store.getCampaigns(ORG, [])).toEqual([]);
    expect(await store.listCampaignMembers(ORG, [])).toEqual([]);
    expect(await store.getActiveCampaignIds(ORG, [])).toEqual(new Map());
    expect(await store.addCampaignCompanies(ORG, CAMPAIGN, [], "u")).toEqual({ ok: true, added: [], already: [], elsewhere: [] });
    expect(log).toHaveLength(0);
  });

  it("the campaign list is newest first and limited; one campaign and the counts are filtered by organization; a status outside the lists is dropped to the safe value", async () => {
    const row = { id: CAMPAIGN, name: "Q1", channel: "carrier pigeon", status: "WEIRD", created_by: "u", created_at: "2026-12-15T10:00:00Z", archived_at: null };
    const { store, log } = methods((_t, calls) => (named(calls, "maybeSingle").length ? { data: row } : { data: [row], count: 7 }));
    const list = await store.listCampaigns(ORG, "archived", 50);
    expect(list[0]).toMatchObject({ channel: "email", status: "ACTIVE" });
    expect(named(log[0].calls, "eq").map(([, a]) => a)).toEqual([["org_id", ORG], ["status", "ARCHIVED"]]);
    expect(named(log[0].calls, "limit")[0]?.[1]).toEqual([50]);
    expect(named(log[0].calls, "order").map(([, a]) => a[0])).toEqual(["created_at", "id"]);
    await store.getCampaign(ORG, CAMPAIGN);
    expect(eqOrg(log[1].calls)).toBe(true);
    expect(await store.countCampaigns(ORG)).toEqual({ active: 7, archived: 7 });
    expect(log.slice(2).every((q) => eqOrg(q.calls) && named(q.calls, "select")[0]?.[1][1] !== undefined)).toBe(true);
  });
});

describe("campaign store (Supabase half): writes", () => {
  const row = { id: CAMPAIGN, name: "Q1", channel: "email", status: "ACTIVE", created_by: "u", created_at: "2026-12-15T10:00:00Z", archived_at: null };

  it("a new campaign carries the organization from the session; a duplicate name (23505) is `name_taken`, any other error fails the request", async () => {
    const ok = methods(() => ({ data: row }));
    expect(await ok.store.insertCampaign(ORG, { id: CAMPAIGN, name: "Q1", channel: "email", created_by: "u" })).toEqual({ ok: true, row: expect.objectContaining({ id: CAMPAIGN }) });
    expect(named(ok.log[0].calls, "insert")[0]?.[1][0]).toEqual({ id: CAMPAIGN, org_id: ORG, name: "Q1", channel: "email", created_by: "u" });
    const dup = methods(() => ({ error: { code: "23505" } }));
    expect(await dup.store.insertCampaign(ORG, { id: CAMPAIGN, name: "q1", channel: "email", created_by: "u" })).toEqual({ ok: false, reason: "name_taken" });
    const bad = methods(() => ({ error: { code: "XX000" } }));
    await expect(bad.store.insertCampaign(ORG, { id: CAMPAIGN, name: "x", channel: "email", created_by: "u" })).rejects.toThrow("fail:insertCampaign:XX000");
  });

  it("an update is filtered by organization and, when asked, by the status the caller read; 23505 is `name_taken`, a guard refusal (23514) or no row is `changed`", async () => {
    const ok = methods(() => ({ data: row }));
    expect((await ok.store.updateCampaign(ORG, CAMPAIGN, { status: "ARCHIVED", archived_at: "2026-12-15T10:00:00Z" }, "ACTIVE")).ok).toBe(true);
    expect(named(ok.log[0].calls, "eq").map(([, a]) => a)).toEqual([["org_id", ORG], ["id", CAMPAIGN], ["status", "ACTIVE"]]);
    expect(named(ok.log[0].calls, "update")[0]?.[1][0]).toEqual({ status: "ARCHIVED", archived_at: "2026-12-15T10:00:00Z" }); // nothing writes `active`: the database trigger frees the members
    const rename = methods(() => ({ data: row }));
    await rename.store.updateCampaign(ORG, CAMPAIGN, { name: "New" });
    expect(named(rename.log[0].calls, "eq").map(([, a]) => a[0])).toEqual(["org_id", "id"]);
    expect(await methods(() => ({ error: { code: "23505" } })).store.updateCampaign(ORG, CAMPAIGN, { name: "Taken" })).toEqual({ ok: false, reason: "name_taken" });
    expect(await methods(() => ({ error: { code: "23514" } })).store.updateCampaign(ORG, CAMPAIGN, { channel: "both" }, "ACTIVE")).toEqual({ ok: false, reason: "changed" });
    expect(await methods(() => ({ data: null })).store.updateCampaign(ORG, CAMPAIGN, { channel: "both" }, "ACTIVE")).toEqual({ ok: false, reason: "changed" });
  });

  it("adding: one insert for the whole call, the organization and the campaign set by the server; success adds them all", async () => {
    const ids = [uuid(1), uuid(2), uuid(3)];
    const { store, log } = methods(() => ({ data: null }));
    expect(await store.addCampaignCompanies(ORG, CAMPAIGN, ids, "u")).toEqual({ ok: true, added: ids, already: [], elsewhere: [] });
    expect(log).toHaveLength(1);
    expect(named(log[0].calls, "insert")[0]?.[1][0]).toEqual(ids.map((company_id) => ({ org_id: ORG, campaign_id: CAMPAIGN, company_id, added_by: "u" })));
  });

  it("adding when a race was lost (23505): the companies are sorted out one by one, already-in this campaign or in another active one", async () => {
    const ids = [uuid(1), uuid(2), uuid(3)];
    let inserts = 0;
    const { store } = methods((table, calls) => {
      if (table === "campaign_companies" && named(calls, "insert").length) {
        inserts += 1;
        const payload = named(calls, "insert")[0][1][0];
        if (Array.isArray(payload)) return { error: { code: "23505" } }; // the whole statement is refused
        return (payload as { company_id: string }).company_id === ids[0] ? { data: null } : { error: { code: "23505" } };
      }
      // the member read after a refusal: ids[1] is already in THIS campaign, ids[2] is held by another campaign
      const wanted = (named(calls, "in")[0]?.[1][1] as string[]) ?? [];
      return { data: wanted.filter((c) => c === ids[1]).map((company_id) => ({ company_id })) };
    });
    expect(await store.addCampaignCompanies(ORG, CAMPAIGN, ids, "u")).toEqual({ ok: true, added: [ids[0]], already: [ids[1]], elsewhere: [ids[2]] });
    expect(inserts).toBe(4); // the statement, then one insert per company
  });

  it("adding to a campaign that was archived meanwhile (the guard refuses, 23514) is `archived`; any other refusal fails the request", async () => {
    const guard = (status: string) =>
      methods((table, calls) => (named(calls, "insert").length ? { error: { code: "23514" } } : table === "campaigns" ? { data: { status } } : { data: [] }));
    expect(await guard("ARCHIVED").store.addCampaignCompanies(ORG, CAMPAIGN, [uuid(1)], "u")).toEqual({ ok: false, reason: "archived" });
    await expect(guard("ACTIVE").store.addCampaignCompanies(ORG, CAMPAIGN, [uuid(1)], "u")).rejects.toThrow("fail:addCampaignCompanies:23514");
    await expect(methods(() => ({ error: { code: "57014" } })).store.addCampaignCompanies(ORG, CAMPAIGN, [uuid(1)], "u")).rejects.toThrow("fail:addCampaignCompanies:57014");
  });

  it("removing: one update of the current membership of that company in that campaign; the row stays as history and `active` is set false by the same update", async () => {
    const ok = methods(() => ({ data: [{ id: uuid(9, "0e0e0e0e") }] }));
    expect(await ok.store.removeCampaignCompany(ORG, CAMPAIGN, uuid(1), "u", "2026-12-15T10:00:00Z")).toBe("removed");
    expect(named(ok.log[0].calls, "update")[0]?.[1][0]).toEqual({ removed_at: "2026-12-15T10:00:00Z", removed_by: "u", active: false });
    expect(named(ok.log[0].calls, "eq").map(([, a]) => a)).toEqual([["org_id", ORG], ["campaign_id", CAMPAIGN], ["company_id", uuid(1)]]);
    expect(named(ok.log[0].calls, "is")[0]?.[1]).toEqual(["removed_at", null]);
    expect(named(ok.log[0].calls, "delete")).toEqual([]); // a removal never deletes
    expect(await methods(() => ({ data: [] })).store.removeCampaignCompany(ORG, CAMPAIGN, uuid(1), "u", "t")).toBe("not_member");
    expect(await methods(() => ({ error: { code: "23514" } })).store.removeCampaignCompany(ORG, CAMPAIGN, uuid(1), "u", "t")).toBe("archived");
  });

  it("no method deletes anything or writes `active` itself, and none writes outside the two campaign tables", async () => {
    const { store, log } = methods(() => ({ data: [row] }));
    await store.insertCampaign(ORG, { id: CAMPAIGN, name: "x", channel: "email", created_by: "u" });
    await store.updateCampaign(ORG, CAMPAIGN, { name: "y" });
    await store.addCampaignCompanies(ORG, CAMPAIGN, [uuid(1)], "u");
    await store.removeCampaignCompany(ORG, CAMPAIGN, uuid(1), "u", "t");
    for (const q of log) {
      expect(["campaigns", "campaign_companies"]).toContain(q.table);
      expect(named(q.calls, "delete")).toEqual([]);
      expect(named(q.calls, "upsert")).toEqual([]);
    }
    const written = log.flatMap((q) => [...named(q.calls, "insert"), ...named(q.calls, "update")]).map(([, a]) => JSON.stringify(a[0]));
    expect(written.filter((w) => w.includes('"active"'))).toEqual([JSON.stringify({ removed_at: "t", removed_by: "u", active: false })]); // only the removal, which the guard allows (true to false)
  });
});
