/**
 * Security tests for the notifications bell (WS-SEC CR-012, plan 4.6; AC68; NFR-SEC-1/2/3, FR-LOG-1, FR-LOG-4). Offline: the fake store and
 * the real route handlers, no database, no network. Source of truth: project-docs/cr012-kickoff.md decisions 3 and 4 and
 * lib/contracts/notifications.ts.
 *   - Cross-organization: a key of EVERY kind that names another organization's row is 404 with the same body as an unknown key, writes
 *     nothing, and is audited CROSS_ORG_ACCESS_DENIED (ids only); the list never shows another organization's events or names.
 *   - The organization and the person always come from the session: a body naming org_id or user_id is refused, a query naming them is ignored,
 *     and one person's marks never change another person's bell.
 *   - Source scans: the bell never reads the audit log (admins only, FR-LOG-4); every read-state query filters by organization AND person;
 *     every source-table query filters by organization (the six tables, outreach_messages for the follow-up reminders of CR-015 phase B included).
 * The database half (no user privilege, guard trigger) is proved offline by sql-policies-cr012.test.ts and live by rls-cr012.test.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NotificationList, type NotificationKind } from "@/lib/contracts";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { POST as readAllRoute } from "@/app/api/notifications/read-all/route";
import { setDeps } from "@/lib/server/deps";
import { fakeDeps, FakeStore } from "@/lib/server/fake-store";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const REVIEWER_A = "11111111-0000-4000-8000-000000000002";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const UNKNOWN = "99999999-0000-4000-8000-000000000009";
const SECRET_NAME = "ORG-B-SECRET-COMPANY";

let store: FakeStore;
const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** A plain date (YYYY-MM-DD) `days` from the server's day: the follow-up dates of the outreach rows. */
const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const read = (body: unknown, url = "http://x/api/notifications/read") => readRoute(new Request(url, { method: "POST", body: JSON.stringify(body) }));
const readAll = (body: unknown, url = "http://x/api/notifications/read-all") => readAllRoute(new Request(url, { method: "POST", body: JSON.stringify(body) }));
const bell = async (url = "http://x/api/notifications") => {
  const res = await listRoute(new Request(url));
  expect(res.status).toBe(200);
  return NotificationList.parse(await res.json());
};
const written = () => JSON.stringify([store.notificationCursors, store.notificationReads]);
const denied = () => store.audits.filter((a) => a.action === "CROSS_ORG_ACCESS_DENIED");

/** One row per source table in `org` (six tables, ten kinds), each giving events (the row id is what a key names). */
function seedOrg(org: string, by: string, name: string) {
  const company = store.id("cccccccc");
  store.companies.push({ org_id: org, id: company, name, domain: `${company}.example`, company_number: null, country: "GB", employees: 10, status: "IMPORTED", hold_reason: null, possible_duplicate_of: null, created_at: ago(60), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  const run = store.id("0b1b1b1b");
  store.runs.push({ org_id: org, id: run, company_id: company, status: "RESEARCHED", message: "", pages_fetched: 1, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: ago(5), created_at: ago(60) });
  const search = store.id("0d1d1d1d");
  store.discoveryRuns.push({ org_id: org, created_by: by, id: search, icp_version: 1, offer_id: UNKNOWN, status: "CONFIRMED", queries: [], signals: [], counts: { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 4 }, message: null, created_at: ago(30), confirmed_at: ago(20), finished_at: ago(29) } as FakeStore["discoveryRuns"][number]);
  const imp = store.id("0d0d0d0d");
  store.importJobs.push({ org_id: org, id: imp, file_name: `${name}.csv`, status: "completed", counts: { total: 1, accepted: 1, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 }, attested_at: ago(40), created_at: ago(40), attested_by: by } as FakeStore["importJobs"][number]);
  const hold = store.id("0f0f0f0f");
  store.holds.push({ id: hold, org_id: org, company_id: company, reason: "MANUAL", note: null, placed_by: by, prior_status: "IMPORTED", released_at: ago(10), released_by: by, placed_at: ago(15) } as FakeStore["holds"][number]);
  const sel = store.id("0e0e0e0e");
  store.selections.push({ org_id: org, id: sel, icp_version: 1, offer_id: UNKNOWN, offer_kind: "REGULAR", selected_by: by, selected_at: ago(25) });
  // A message that a person marked as sent, with a follow-up date that has arrived and no outcome yet (CR-015 phase B).
  const msg = store.id("0a0a0a0a");
  store.outreachMessages.push({ org_id: org, id: msg, draft_id: store.id("0d0d0d0d"), company_id: company, channel: "email", sent_on: dayOffset(-4), sent_by: by, outcome: null, outcome_at: null, outcome_by: null, follow_up_on: dayOffset(-1), campaign_id: null, created_at: ago(60) });
  const row: Record<NotificationKind, string> = {
    research_finished: run, discovery_finished: search, discovery_failed: search, discovery_confirmed: search, import_finished: imp, import_failed: imp,
    hold_placed: hold, hold_released: hold, offer_selected: sel, follow_up_due: msg,
  };
  return row;
}

let rowsA: Record<NotificationKind, string>;
let rowsB: Record<NotificationKind, string>;

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG_A, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG_A, ADMIN_A, ["admin"]);
  store.addMember(ORG_A, REVIEWER_A, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  rowsA = seedOrg(ORG_A, ADMIN_A, "Org A Co");
  rowsB = seedOrg(ORG_B, ADMIN_B, SECRET_NAME);
  as(ADMIN_A);
});
afterEach(() => setDeps(null));

describe("cross-organization keys (AC68, NFR-SEC-2)", () => {
  it("the seed gives Org B an event of every kind except a failed search and a failed import (its rows exist all the same)", async () => {
    as(ADMIN_B);
    expect((await bell()).notifications.map((i) => i.kind).sort()).toEqual(NOTIFICATION_KINDS.filter((k) => k !== "discovery_failed" && k !== "import_failed").sort());
  });

  for (const kind of NOTIFICATION_KINDS) {
    it(`${kind}: Org B's row is 404 with the same body as an unknown key, writes nothing, and is audited with the key only`, async () => {
      const before = written();
      const foreign = await read({ keys: [`${kind}:${rowsB[kind]}`] });
      const unknown = await read({ keys: [`${kind}:${UNKNOWN}`] });
      expect(foreign.status).toBe(404);
      expect(unknown.status).toBe(404);
      const text = await foreign.text();
      expect(text).toBe(await unknown.text());
      expect(text).not.toContain(rowsB[kind]);
      expect(written()).toBe(before);
      expect(denied()).toEqual([{ orgId: ORG_A, actor: ADMIN_A, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: `${kind}:${rowsB[kind]}` }]);
      expect(JSON.stringify(store.audits)).not.toContain(SECRET_NAME);
    });
  }

  it("a batch with one foreign key writes none of the good keys, for any role", async () => {
    for (const who of [ADMIN_A, REVIEWER_A]) {
      as(who);
      const res = await read({ keys: [`research_finished:${rowsA.research_finished}`, `offer_selected:${rowsA.offer_selected}`, `hold_placed:${rowsB.hold_placed}`] });
      expect(res.status).toBe(404);
    }
    expect(written()).toBe("[[],[]]");
    expect(denied().map((a) => [a.actor, a.targetId])).toEqual([[ADMIN_A, `hold_placed:${rowsB.hold_placed}`], [REVIEWER_A, `hold_placed:${rowsB.hold_placed}`]]);
  });

  it("the list never shows another organization's events, ids or names, and Org B's marks never change Org A's bell", async () => {
    const a = JSON.stringify(await bell());
    for (const id of Object.values(rowsB)) expect(a).not.toContain(id);
    expect(a).not.toContain(SECRET_NAME);
    as(ADMIN_B);
    await readAll({});
    expect((await bell()).unread_count).toBe(0);
    as(ADMIN_A);
    expect((await bell()).unread_count).toBe(8);
  });
});

describe("the organization and the person come from the session only", () => {
  it("a body that names org_id or user_id is refused and writes nothing", async () => {
    for (const body of [{ keys: [`research_finished:${rowsA.research_finished}`], org_id: ORG_B }, { keys: [`research_finished:${rowsA.research_finished}`], user_id: REVIEWER_A }]) {
      expect((await read(body)).status).toBe(400);
    }
    for (const body of [{ org_id: ORG_B }, { user_id: REVIEWER_A }, { up_to: ago(1), org_id: ORG_B }]) expect((await readAll(body)).status).toBe(400);
    expect(written()).toBe("[[],[]]");
  });

  it("a query that names another organization or person is ignored", async () => {
    await readAll({}, `http://x/api/notifications/read-all?org_id=${ORG_B}&user_id=${ADMIN_B}`);
    await read({ keys: [`hold_placed:${rowsA.hold_placed}`] }, `http://x/api/notifications/read?org_id=${ORG_B}&user_id=${REVIEWER_A}`);
    expect(store.notificationCursors.map((c) => [c.org_id, c.user_id])).toEqual([[ORG_A, ADMIN_A]]);
    expect(store.notificationReads).toEqual([]); // covered by the cursor just set, so no mark was needed
    const b = await bell(`http://x/api/notifications?org_id=${ORG_B}&user_id=${ADMIN_B}`);
    expect(JSON.stringify(b)).not.toContain(SECRET_NAME);
  });

  it("one person's marks and cursor never change a teammate's bell", async () => {
    await read({ keys: [`research_finished:${rowsA.research_finished}`] });
    as(REVIEWER_A);
    const before = await bell();
    expect(before.unread_count).toBe(8);
    expect(before.notifications.every((i) => !i.read)).toBe(true);
    as(ADMIN_A);
    await readAll({});
    as(REVIEWER_A);
    expect((await bell()).unread_count).toBe(8);
    expect(store.notificationReads.every((r) => r.user_id === ADMIN_A) && store.notificationCursors.every((c) => c.user_id === ADMIN_A)).toBe(true);
  });
});

describe("source scans", () => {
  const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[\s;,{(])\/\/[^\n]*/gm, "$1");
  const files = ["lib/server/notifications-store.ts", "lib/server/notifications-service.ts", "lib/domain/notifications.ts", "app/api/notifications/route.ts", "app/api/notifications/read/route.ts", "app/api/notifications/read-all/route.ts"];
  const store = src("lib/server/notifications-store.ts");
  const supabase = store
    .slice(store.indexOf("export function createSupabaseNotificationsMethods"), store.indexOf("export interface FakeNotificationTables"))
    .replace(/\s*\n\s*\./g, "."); // one line per query chain
  const chains = (table: string) => supabase.split(/(?=db\(\))/).filter((c) => c.startsWith(`db().from("${table}")`)).map((c) => c.split(/\n\s*(?:if|const|return)\b/)[0]);

  it("the bell never reads the audit log (admins only, FR-LOG-4) and never counts audit events", () => {
    for (const f of files) {
      expect(src(f), f).not.toMatch(/audit_events|countAuditEvents/);
    }
  });

  it("every route checks the session first and passes only the session to the service", () => {
    for (const f of files.filter((x) => x.startsWith("app/"))) {
      const s = src(f);
      expect(s, f).toMatch(/const ctx = await requireUser\(\);/);
      expect(s, f).not.toMatch(/org_id|user_id|orgId|userId|searchParams|headers/);
    }
    const service = src("lib/server/notifications-service.ts");
    const calls = [...service.matchAll(/store\.(?!audit\b)(\w+)\(/g)].map((m) => [m[1], service.slice(m.index, service.indexOf(";", m.index))] as const);
    expect(calls.map(([name]) => name).sort()).toEqual(["advanceNotificationCursor", "loadNotificationReadState", "loadNotificationSources", "notificationRowsInOtherOrg", "saveNotificationReads"]);
    for (const [name, call] of calls) {
      expect(call, name).toContain("ctx.org.id");
      if (!/loadNotificationSources|notificationRowsInOtherOrg/.test(name)) expect(call, name).toMatch(/ctx\.org\.id, ctx\.user\.id/);
    }
    expect(service).toMatch(/store\.audit\(\{ orgId: ctx\.org\.id, actor: ctx\.user\.id, action: "CROSS_ORG_ACCESS_DENIED"/);
  });

  it("every read-state query filters by organization AND person (service role), and every upsert writes both", () => {
    const rs = [...chains("notification_cursors"), ...chains("notification_reads")];
    expect(rs.length).toBeGreaterThanOrEqual(6);
    for (const c of rs) {
      if (/\.upsert\(/.test(c)) continue;
      expect(c).toMatch(/\.eq\("org_id", orgId\)/);
      expect(c).toMatch(/\.eq\("user_id", userId\)/);
    }
    expect(supabase).toMatch(/\{ org_id: orgId, user_id: userId, read_all_at: to \}/);
    expect(supabase).toMatch(/\(\{ org_id: orgId, user_id: userId, event_key: r\.key, event_at: r\.at, read_at: readAt \}\)/);
    expect(supabase).toMatch(/\.lt\("read_all_at", to\)/); // the forward-only move is decided by the database
  });

  it("every source-table query filters by organization; the cross-organization check only looks at other organizations", () => {
    for (const t of ["research_runs", "discovery_runs", "import_jobs", "holds", "offer_selections", "outreach_messages"]) {
      const cs = chains(t);
      expect(cs.length, t).toBe(1);
      expect(cs[0]).toMatch(/\.eq\("org_id", orgId\)/);
    }
    expect(supabase).toMatch(/db\(\)\.from\(table\)\.select\("id"\)\.in\("id", rowIds\)\.neq\("org_id", orgId\)/);
    expect(supabase).toMatch(/\.eq\("reason", "MANUAL"\)/); // automatic import holds never reach the bell
    // the follow-up reminders: the SQL form of isFollowUpDue (no outcome yet, a date from the window's first day to the server's day), never more than that
    expect(chains("outreach_messages")[0]).toMatch(/\.is\("outcome", null\)\.not\("follow_up_on", "is", null\)\.gte\("follow_up_on", dayOfInstant\(sinceIso\)\)\.lte\("follow_up_on", today\)/);
  });
});
