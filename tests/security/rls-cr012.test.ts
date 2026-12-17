/**
 * LIVE tests for notification_cursors and notification_reads, the bell's read state (WS-SEC CR-012, plan 4.6; AC68 security half;
 * NFR-SEC-1/2/3). Proves through the Data API and direct server writes that: NO user session (even an admin, even for their own rows) and no
 * anonymous caller can read, insert, update or delete either table (the routes use the service role, filtered by the signed-in person and
 * organization); the server can write read state only for a person with an ACTIVE membership of that organization (never a member of another
 * organization, an invited or removed member); a read's key must be `kind:uuid` with a known kind; a row never moves to another person or
 * organization; the server cannot delete a cursor (no DELETE grant); and (when APP_BASE_URL is set) POST /api/notifications/read answers a key
 * naming another organization's row with the same 404 as an unknown key, writes nothing and audits CROSS_ORG_ACCESS_DENIED.
 *
 * NEEDS COORDINATOR RUN: skipped without NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.
 * Run after the be and sec CR-012 migrations are applied (20261208010100, 20261208030000, 20261208030100; the route part also needs
 * 20261208010200 discovery_runs.finished_at, which the bell reads); tests skip cleanly when a probe finds the tables missing, and the guard
 * tests skip (with a warning) when the guard is not applied yet.
 * CR-015 phase B: the guard function was replaced by 20261215050000_sec_cr015_bell_follow_up_guard.sql, which adds the tenth kind `follow_up_due`. The guard tests below
 * list ALL TEN kinds (compared with NOTIFICATION_KINDS, so a kind added to the contract without a guard change fails here), refuse the near misses of the new kind, and fail
 * (not skip) with the name of that migration when the old nine-kind pattern is still in force.
 * CR-016 phase E2: the function was replaced once more by 20261216010000_sec_cr016_bell_guard.sql, which adds the eleventh and twelfth kinds `linkedin_needs_person` and
 * `linkedin_connection_accepted`. The guard tests list ALL TWELVE kinds (compared with NOTIFICATION_KINDS), refuse the near misses of the two new kinds, and fail (not skip) with the
 * name of that migration when the ten-kind pattern is still in force.
 * ASSUMPTIONS: columns as in 20261208010100_be_cr012_notifications.sql; research_runs (org_id, company_id, status, ended_at) for the route seed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS } from "../../lib/contracts/notifications";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient, type TestUser } from "../support/supabase";

const skip = skipReason(false);
announceSkip("rls-cr012", skip);

const ZERO = "00000000-0000-4000-8000-0000000000ff";
const TABLES = ["notification_cursors", "notification_reads"] as const;
/**
 * The kinds the guard must accept: the nine of CR-012, `follow_up_due` (CR-015 phase B, migration 20261215050000) and the two LinkedIn kinds (CR-016 phase E2, migration 20261216010000).
 * Written out here and compared with the contract below.
 */
const GUARD_KINDS = [
  "research_finished", "discovery_finished", "discovery_failed", "discovery_confirmed", "import_finished", "import_failed", "hold_placed", "hold_released", "offer_selected",
  "follow_up_due",
  "linkedin_needs_person", "linkedin_connection_accepted",
  "reply_needs_you", "meeting_booked", // CR-018: 20261217030300_be_cr018_bell_reply_kinds_guard.sql
] as const;
const LATER_KINDS = { follow_up_due: "20261215050000_sec_cr015_bell_follow_up_guard.sql", linkedin_needs_person: "20261216010000_sec_cr016_bell_guard.sql", linkedin_connection_accepted: "20261216010000_sec_cr016_bell_guard.sql", reply_needs_you: "20261217030300_be_cr018_bell_reply_kinds_guard.sql", meeting_booked: "20261217030300_be_cr018_bell_reply_kinds_guard.sql" } as const;

describe.skipIf(!!skip)("CR-012 bell read state: server only, one person in one organization (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let invited: TestUser;
  let removed: TestUser;
  let orgA = "";
  let orgB = "";
  let tables = false;
  let guard = false;
  let n = 0;

  const key = (kind = "research_finished") => `${kind}:${crypto.randomUUID()}`;
  const cursor = (org: string, user: string, over: Record<string, unknown> = {}) => ({ org_id: org, user_id: user, read_all_at: new Date().toISOString(), ...over });
  const readRow = (org: string, user: string, over: Record<string, unknown> = {}) => ({ org_id: org, user_id: user, event_key: key(), event_at: new Date(Date.now() - ++n * 1000).toISOString(), ...over });
  const insC = (row: Record<string, unknown>) => h.service("POST", "/notification_cursors", row, "return=representation");
  const insR = (row: Record<string, unknown>) => h.service("POST", "/notification_reads", row, "return=representation");
  const refused = (r: { status: number; text: string }, why: string) => expect(r.status, `${why}: ${r.text.slice(0, 120)}`).toBeGreaterThanOrEqual(400);
  const none = (r: { status: number; json: unknown }) => (r.status === 200 && Array.isArray(r.json) ? r.json.length : 0);
  const count = async (table: string, query: string) => ((await h.service("GET", `/${table}?select=org_id&${query}`)).json as unknown[]).length;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    orgA = (await h.createTestOrg("cr12a")).id;
    orgB = (await h.createTestOrg("cr12b")).id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA, ["researcher"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    invited = await h.createTestUser(null, ["researcher"]);
    await h.addMembership(orgA, invited, ["researcher"], "invited");
    removed = await h.createTestUser(orgA, ["researcher"]);
    await h.service("PATCH", `/memberships?org_id=eq.${orgA}&user_id=eq.${removed.id}`, { status: "removed" });
    tables = (await h.service("GET", "/notification_cursors?select=org_id&limit=1")).status === 200 && (await h.service("GET", "/notification_reads?select=org_id&limit=1")).status === 200;
    if (tables) {
      const probe = await insR(readRow(orgA, adminA.user.id));
      tables = probe.status === 201;
      if (!tables) console.warn(`[rls-cr012] seed rejected (columns differ from the BE migration?): ${probe.text.slice(0, 160)}; tests SKIP`);
      else {
        const bad = await insR(readRow(orgA, adminA.user.id, { event_key: "probe:not-a-key" }));
        guard = bad.status >= 400;
        if (!guard) console.warn("[rls-cr012] sec CR-012 guard not applied: guard tests SKIP until 20261208030000 and 20261208030100 are applied");
      }
    } else console.warn("[rls-cr012] notification tables not found: tests SKIP");
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("no user session (admin or researcher) can read, insert, update or delete read state, not even their own rows", async (ctx) => {
    if (!tables) return ctx.skip();
    expect((await insC(cursor(orgA, adminA.user.id))).status).toBe(201);
    expect((await insR(readRow(orgA, researcherA.user.id))).status).toBe(201);
    for (const client of [adminA, researcherA]) {
      const me = client.user.id;
      for (const t of TABLES) {
        const r = await client.rest("GET", `/${t}?select=*`);
        expect(none(r), `${t}: no user read`).toBe(0);
      }
      refused(await client.rest("POST", "/notification_cursors", cursor(orgA, me), "return=representation"), "no user cursor insert");
      refused(await client.rest("POST", "/notification_reads", readRow(orgA, me), "return=representation"), "no user read insert");
      expect(none(await client.rest("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${me}`, { read_all_at: "2000-01-01T00:00:00Z" }, "return=representation")), "no user cursor update").toBe(0);
      for (const t of TABLES) {
        expect(none(await client.rest("DELETE", `/${t}?org_id=eq.${orgA}&user_id=eq.${me}`, undefined, "return=representation")), `${t}: no user delete`).toBe(0);
      }
    }
    expect(await count("notification_cursors", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`), "the cursor is still there").toBe(1);
    const still = (await h.service("GET", `/notification_cursors?select=read_all_at&org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`)).json as { read_all_at: string }[];
    expect(still[0].read_all_at.startsWith("2000")).toBe(false);
    expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`), "the read is still there").toBeGreaterThanOrEqual(1);
  });

  it("another organization's admin sees none of Org A's read state", async (ctx) => {
    if (!tables) return ctx.skip();
    await insR(readRow(orgA, adminA.user.id));
    for (const t of TABLES) expect(none(await adminB.rest("GET", `/${t}?select=*&org_id=eq.${orgA}`)), t).toBe(0);
  });

  it("anon can neither read nor write either table", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const t of TABLES) {
      const r = await fetch(`${live!.url}/rest/v1/${t}?select=*`, { headers: { apikey: live!.publishable } });
      expect(r.status === 200 ? await r.json() : []).toEqual([]);
      const w = await fetch(`${live!.url}/rest/v1/${t}`, { method: "POST", headers: { apikey: live!.publishable, "content-type": "application/json" }, body: JSON.stringify(t === "notification_reads" ? readRow(orgA, adminA.user.id) : cursor(orgA, adminA.user.id)) });
      expect(w.status).toBeGreaterThanOrEqual(400);
    }
  });

  describe("guard trigger and grants (needs the sec CR-012 migrations)", () => {
    it("the server writes read state for an active member of the organization", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      expect((await insC(cursor(orgA, researcherA.user.id))).status).toBe(201);
      expect([...GUARD_KINDS], "the live list is the contract's list (a kind added to NOTIFICATION_KINDS needs a guard migration and a line here)").toEqual([...NOTIFICATION_KINDS]);
      for (const kind of GUARD_KINDS) {
        const r = await insR(readRow(orgA, researcherA.user.id, { event_key: key(kind) }));
        const hint = kind in LATER_KINDS ? ` (is migration ${LATER_KINDS[kind as keyof typeof LATER_KINDS]} applied? an older pattern refuses this key)` : "";
        expect(r.status, `${kind}: ${r.text.slice(0, 120)}${hint}`).toBe(201);
      }
    });

    it("the ten-kind pattern is gone: a linkedin_needs_person and a linkedin_connection_accepted key are accepted on insert and on update for an active member, and still refused for anyone else", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      for (const kind of ["linkedin_needs_person", "linkedin_connection_accepted"] as const) {
        const k = key(kind);
        const ins = await insR(readRow(orgA, adminA.user.id, { event_key: k }));
        expect(ins.status, `insert of ${k.slice(0, 30)}...: ${ins.text.slice(0, 160)} (the ten-kind pattern refuses it; migration 20261216010000_sec_cr016_bell_guard.sql adds it)`).toBe(201);
        const own = readRow(orgA, adminA.user.id);
        expect((await insR(own)).status).toBe(201);
        const at = `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(own.event_key as string)}`;
        const to = key(kind);
        const moved = await h.service("PATCH", `/notification_reads?${at}`, { event_key: to }, "return=representation");
        expect(moved.status, `update to ${to.slice(0, 30)}...: ${moved.text.slice(0, 160)}`).toBe(200);
        refused(await h.service("PATCH", `/notification_reads?org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(to)}`, { event_key: key(`${kind}_x`) }, "return=representation"), `update to a lookalike of ${kind}`);
        for (const [who, id] of [["a member of another organization", adminB.user.id], ["an invited member", invited.id], ["a removed member", removed.id], ["no such person", ZERO]] as [string, string][]) {
          refused(await insR(readRow(orgA, id, { event_key: key(kind) })), `${kind} for ${who}`);
        }
        refused(await insR(readRow(orgB, adminA.user.id, { event_key: key(kind) })), `${kind}: Org A's admin in Org B`);
        expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(k)}`), "the accepted row is there").toBe(1);
      }
    });

    it("the nine-kind pattern is gone: a follow_up_due key is accepted on insert and on update for an active member of the organization, and still refused for anyone else", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const k = key("follow_up_due");
      const ins = await insR(readRow(orgA, adminA.user.id, { event_key: k }));
      expect(ins.status, `insert of ${k.slice(0, 20)}...: ${ins.text.slice(0, 160)} (the old pattern lists nine kinds; migration 20261215050000 adds the tenth)`).toBe(201);
      // the trigger also runs on update: an existing read re-keyed to a follow_up_due key is accepted, and the same re-key to a made-up kind is refused
      const own = readRow(orgA, adminA.user.id);
      expect((await insR(own)).status).toBe(201);
      const at = `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(own.event_key as string)}`;
      const to = key("follow_up_due");
      const moved = await h.service("PATCH", `/notification_reads?${at}`, { event_key: to }, "return=representation");
      expect(moved.status, `update to ${to.slice(0, 20)}...: ${moved.text.slice(0, 160)}`).toBe(200);
      refused(await h.service("PATCH", `/notification_reads?org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(to)}`, { event_key: key("follow_up_due_x") }, "return=representation"), "update to a lookalike kind");
      // the person rule still applies to the new kind
      for (const [who, id] of [["a member of another organization", adminB.user.id], ["an invited member", invited.id], ["a removed member", removed.id], ["no such person", ZERO]] as [string, string][]) {
        refused(await insR(readRow(orgA, id, { event_key: key("follow_up_due") })), `follow_up_due for ${who}`);
      }
      refused(await insR(readRow(orgB, adminA.user.id, { event_key: key("follow_up_due") })), "follow_up_due: Org A's admin in Org B");
      expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(k)}`), "the accepted row is there").toBe(1);
    });

    it("refuses read state for a person who is not an active member of that organization", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const people: [string, string][] = [["a member of another organization", adminB.user.id], ["an invited member", invited.id], ["a removed member", removed.id], ["no such person", ZERO]];
      for (const [who, id] of people) {
        refused(await insC(cursor(orgA, id)), `cursor: ${who}`);
        refused(await insR(readRow(orgA, id)), `read: ${who}`);
      }
      refused(await insC(cursor(orgB, adminA.user.id)), "cursor: Org A's admin in Org B");
      refused(await insR(readRow(orgB, adminA.user.id)), "read: Org A's admin in Org B");
      expect(await count("notification_cursors", `org_id=eq.${orgB}&user_id=eq.${adminA.user.id}`)).toBe(0);
      for (const id of [invited.id, removed.id]) expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${id}`)).toBe(0);
    });

    it("refuses a key that is not kind:uuid with a known kind and a lower-case uuid", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const u = crypto.randomUUID();
      const bad: [string, string][] = [
        ["unknown kind", `company_updated:${u}`], ["upper-case kind", `RESEARCH_FINISHED:${u}`], ["upper-case uuid", `research_finished:${u.toUpperCase()}`],
        ["not a uuid", "research_finished:not-a-uuid"], ["no kind", `:${u}`], ["no id", "research_finished:"], ["leading space", ` research_finished:${u}`],
        ["trailing text", `research_finished:${u}x`], ["two keys", `research_finished:${u},hold_placed:${u}`], ["newline", `research_finished:${u}\n`],
        ["empty", ""], ["over 80 characters", `research_finished:${u}${"a".repeat(40)}`],
        // the tenth kind (CR-015 phase B) is held to the same rules: close misses of `follow_up_due` are no kind
        ["upper-case follow_up_due", `FOLLOW_UP_DUE:${u}`], ["mixed-case follow_up_due", `Follow_Up_Due:${u}`], ["follow_up_due with an upper-case uuid", `follow_up_due:${u.toUpperCase()}`],
        ["follow_up_due without an id", "follow_up_due:"], ["follow_up_due with a text id", "follow_up_due:msg_1"], ["follow_up_due with trailing text", `follow_up_due:${u}x`],
        ["follow_up_due with a leading space", ` follow_up_due:${u}`], ["follow_up_due, newline after", `follow_up_due:${u}\n`], ["two follow_up_due keys", `follow_up_due:${u},follow_up_due:${u}`],
        ["a longer kind that starts with follow_up_due", `follow_up_due_soon:${u}`], ["a shorter kind", `follow_up:${u}`], ["a kind that ends with follow_up_due", `x_follow_up_due:${u}`],
        ["follow_up_due, then another kind's name", `follow_up_due_research_finished:${u}`], ["a dash for the underscores", `follow-up-due:${u}`], ["a space in the kind", `follow up due:${u}`],
        // the eleventh and twelfth kinds (CR-016 phase E2) are held to the same rules
        ["upper-case linkedin_needs_person", `LINKEDIN_NEEDS_PERSON:${u}`], ["linkedin_needs_person with an upper-case uuid", `linkedin_needs_person:${u.toUpperCase()}`], ["linkedin_needs_person without an id", "linkedin_needs_person:"],
        ["linkedin_needs_person with a text id", "linkedin_needs_person:task_1"], ["linkedin_needs_person with trailing text", `linkedin_needs_person:${u}x`], ["linkedin_needs_person, newline after", `linkedin_needs_person:${u}\n`],
        ["a longer kind that starts with linkedin_needs_person", `linkedin_needs_person_soon:${u}`], ["a shorter kind", `linkedin_needs:${u}`], ["a dash for the underscores", `linkedin-needs-person:${u}`],
        ["upper-case linkedin_connection_accepted", `Linkedin_Connection_Accepted:${u}`], ["linkedin_connection_accepted with an upper-case uuid", `linkedin_connection_accepted:${u.toUpperCase()}`], ["linkedin_connection_accepted without an id", "linkedin_connection_accepted:"],
        ["linkedin_connection_accepted with a text id", "linkedin_connection_accepted:contact_1"], ["linkedin_connection_accepted with a leading space", ` linkedin_connection_accepted:${u}`], ["two linkedin_connection_accepted keys", `linkedin_connection_accepted:${u},linkedin_connection_accepted:${u}`],
        ["a longer kind that starts with linkedin_connection_accepted", `linkedin_connection_accepted_x:${u}`], ["a shorter kind", `linkedin_connection:${u}`], ["a space in the kind", `linkedin connection accepted:${u}`],
      ];
      for (const [name, event_key] of bad) refused(await insR(readRow(orgA, adminA.user.id, { event_key })), name);
      refused(await insR(readRow(orgA, adminA.user.id, { event_key: null })), "null key");
    });

    it("a row never moves to another person or organization, even for the server", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const r = readRow(orgA, adminA.user.id);
      expect((await insR(r)).status).toBe(201);
      const at = `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}&event_key=eq.${encodeURIComponent(r.event_key as string)}`;
      refused(await h.service("PATCH", `/notification_reads?${at}`, { user_id: researcherA.user.id }, "return=representation"), "read: to a teammate");
      refused(await h.service("PATCH", `/notification_reads?${at}`, { org_id: orgB, user_id: adminB.user.id }, "return=representation"), "read: to Org B");
      refused(await h.service("PATCH", `/notification_reads?${at}`, { event_key: "not-a-key" }, "return=representation"), "read: to a bad key");
      await insC(cursor(orgA, adminA.user.id));
      refused(await h.service("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`, { user_id: researcherA.user.id }, "return=representation"), "cursor: to a teammate");
      expect(await count("notification_reads", at)).toBe(1);
      const moved = await h.service("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`, { read_all_at: new Date().toISOString() }, "return=representation");
      expect(moved.status, `the server can move the time: ${moved.text.slice(0, 120)}`).toBe(200);
    });

    it("the server cannot delete a cursor (no DELETE grant) but can prune reads", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      await insC(cursor(orgA, researcherA.user.id));
      refused(await h.service("DELETE", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`, undefined, "return=representation"), "no cursor delete");
      expect(await count("notification_cursors", `org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`)).toBe(1);
      const r = readRow(orgA, researcherA.user.id);
      await insR(r);
      const del = await h.service("DELETE", `/notification_reads?org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}&event_key=eq.${encodeURIComponent(r.event_key as string)}`, undefined, "return=representation");
      expect(del.status, del.text.slice(0, 120)).toBe(200);
    });
  });

  describe.skipIf(!appBase)("routes (needs APP_BASE_URL): POST /api/notifications/read", () => {
    let runB: string | null = null;

    beforeAll(async () => {
      if (!tables) return;
      try {
        const c = await h.seed<{ id: string }>("companies", { org_id: orgB, name: "CR012 Org B Secret Co", domain_normalized: `cr012-${Date.now()}.example`, country: "GB", source_of_record: "seed", collected_on: "2026-12-01" });
        const r = await h.service("POST", "/research_runs", { org_id: orgB, company_id: c.id, status: "RESEARCHED", ended_at: new Date().toISOString() }, "return=representation");
        runB = r.status === 201 ? (r.json as { id: string }[])[0].id : null;
        if (!runB) console.warn(`[rls-cr012] research_run seed failed: ${r.text.slice(0, 140)}`);
      } catch (e) {
        console.warn(`[rls-cr012] route seed failed: ${String(e).slice(0, 140)}`);
      }
    }, 60_000);

    it("Org A naming Org B's research run gets the same 404 as an unknown key, writes nothing, and is audited", async (ctx) => {
      if (!tables || !runB) return ctx.skip();
      const before = await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`);
      const foreign = `research_finished:${runB}`;
      const real = await adminA.app("POST", "/api/notifications/read", { keys: [foreign] });
      const unknown = await adminA.app("POST", "/api/notifications/read", { keys: [`research_finished:${ZERO}`] });
      expectCrossOrgDenied(real, unknown);
      expect(real.text).not.toContain(runB);
      expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`), "nothing was written").toBe(before);
      expect(await count("notification_reads", `org_id=eq.${orgB}`), "nothing was written in Org B").toBe(0);
      const audits = (await h.auditEvents(orgA, "CROSS_ORG_ACCESS_DENIED")).filter((a) => a.target_id === foreign);
      expect(audits.length).toBe(1);
      expect(audits[0].target_type).toBe("notification");
      expect(audits[0].actor).toBe(adminA.user.id);
      expect(JSON.stringify(audits[0].details ?? {})).not.toContain("Secret");
    });

    it("Org A's bell never lists Org B's events, and a body naming another organization is refused", async (ctx) => {
      if (!tables || !runB) return ctx.skip();
      const list = await adminA.app("GET", "/api/notifications");
      expect(list.status, list.text.slice(0, 120)).toBe(200);
      expect(list.text).not.toContain(runB);
      expect(list.text).not.toContain("Org B Secret");
      const forged = await adminA.app("POST", "/api/notifications/read-all", { org_id: orgB });
      expect(forged.status).toBe(400);
      expect(await count("notification_cursors", `org_id=eq.${orgB}`)).toBe(0);
    });
  });
});
