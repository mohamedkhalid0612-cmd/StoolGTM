/**
 * LIVE tests for the database half of CR-016 phase E2, the bell's read-mark guard (project-docs/cr016-kickoff.md phase E2; migration 20261216010000_sec_cr016_bell_guard.sql; NFR-SEC-1/2/4).
 * Pattern and skip rules of tests/security/rls-cr012.test.ts and tests/security/rls-cr016.test.ts. WS-QA. WRITTEN, NOT RUN: the migration is not applied yet; the coordinator applies it after the
 * owner's yes and runs this file against the development database (it needs no running app).
 *
 * The migration replaces ONE function, `private.cr012_check_notification_owner()` (a third time: 20261208030100, 20261215050000, now 20261216010000), so that the key of a bell read mark may also be
 * of the eleventh and twelfth kinds, `linkedin_needs_person` and `linkedin_connection_accepted`. tests/security/rls-cr012.test.ts already proves the two new kinds are accepted; this file proves the
 * REPLACED guard as a whole, because a replaced function is where a rule is easily dropped by accident:
 *   A. "the replaced guard" (Data API and service role; needs only the three Supabase variables): the twelve kinds are accepted on insert AND on update (compared with NOTIFICATION_KINDS); a kind
 *      that is not in the list is refused on insert and on update; for EVERY one of the twelve kinds close misses of the key are refused (upper-case hex, text or a space or a newline around the key,
 *      two keys, no dashes, a short or long uuid, braces, a second segment, another case or spelling of the kind, a text id, no id); a person who is not an ACTIVE member of that organization (a member
 *      of another organization, a person with no membership, an invited one, a removed one, no such person) is refused for every kind and for the "read all" cursor; a row can never move to another
 *      person or organization. A refusal is always a check violation (23514, HTTP 400) and nothing is stored. When the migration is NOT applied the cases FAIL (they do not skip, and they do not pass by
 *      accident: an old guard refuses the new kinds, which is the failure that names the migration).
 *   B. "the six CR-016 tables stay closed": anonymous and signed-in users (an Admin and a Researcher of the same organization, an Admin of another) still read and write NONE of `outreach_contacts`,
 *      `companion_devices`, `companion_pairings`, `companion_pairing_failures`, `linkedin_settings`, `linkedin_tasks` (one case per table: SELECT, INSERT, UPDATE and DELETE; rows seeded with the secret
 *      key are not visible; the tables are the same after). The E1 file proves this too; it is repeated here because a migration of the bell must not be able to change it, and it is cheap.
 *   C. "the catalog" (optional, SUPABASE_ACCESS_TOKEN, read-only SELECTs on pg_catalog): the function is still SECURITY DEFINER with an empty search_path, language plpgsql, returns trigger, owned by
 *      the owner of the bell tables, NOT executable by anon, authenticated or PUBLIC, defined once; its key pattern lists exactly the contract's kinds and behaves like `NotificationKey`; both
 *      triggers exist on the right tables, enabled, BEFORE INSERT OR UPDATE, FOR EACH ROW, and no other trigger uses the function; the two bell tables keep row security, no policy and their grants.
 *
 * Everything this file makes is a `test_` organization and `qa-...@qa.example` users (the harness removes them); the rows of the six CR-016 tables are counted before and after (a CR-016 run leaves none
 * behind) and the wrong-pairing-code table is emptied at the end because the table has no organization (the same rule as rls-cr016).
 *
 * HOW TO RUN (one file at a time; the three Supabase variables; no APP_BASE_URL; SUPABASE_ACCESS_TOKEN only for the catalog group):
 *   node node_modules/vitest/vitest.mjs run tests/security/rls-cr016-e2.test.ts
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NotificationKey } from "../../lib/contracts/notifications";
import { announceSkip, live, skipReason } from "../support/env";
import { catalogQuery, catalogSkipReason, inBatches } from "../support/cr015";
import { MINUTE, deletePairingFailures, isoIn, leakCounts, seedContact, seedDevice, seedTask, sha256, type Leaks, type M5World } from "../support/cr016-live";
import { createHarness, type Harness, type HttpResult, type TestClient, type TestUser } from "../support/supabase";

const skipDb = skipReason(false);
const skipCatalog = skipDb ?? catalogSkipReason();
announceSkip("rls-cr016-e2 (the replaced bell guard, the six CR-016 tables)", skipDb);
announceSkip("rls-cr016-e2 (catalog)", skipCatalog);

const T = 600_000;
const MIGRATION = "20261216010000_sec_cr016_bell_guard.sql";
const ZERO = "00000000-0000-4000-8000-0000000000ff";
const FUNCTION_NAME = "cr012_check_notification_owner";
const TABLES = ["notification_cursors", "notification_reads"] as const;
const SIX_TABLES = ["outreach_contacts", "companion_devices", "companion_pairings", "companion_pairing_failures", "linkedin_settings", "linkedin_tasks"] as const;
/** The kinds the guard must accept, written out here and compared with the contract below (a kind added to NOTIFICATION_KINDS needs a guard migration and a line here). */
const GUARD_KINDS = [
  "research_finished", "discovery_finished", "discovery_failed", "discovery_confirmed", "import_finished", "import_failed", "hold_placed", "hold_released", "offer_selected",
  "follow_up_due",
  "linkedin_needs_person", "linkedin_connection_accepted",
  "reply_needs_you", "meeting_booked", // CR-018: 20261217030300_be_cr018_bell_reply_kinds_guard.sql
] as const;
const NEW_KINDS = ["linkedin_needs_person", "linkedin_connection_accepted"] as const;
/** What the guard says for a key that is not `kind:uuid` with a known kind and a lower-case uuid, for a person who is not an active member, and for a row that moves. */
const KEY_RULE = /a notification key is kind:uuid with a known kind and a lower-case uuid/;
const MEMBER_RULE = /notification read state needs an active membership of that person in that organization/;
const MOVE_RULE = /notification read state cannot move to another person or organization/;

/** Close misses of a key of `kind` that the guard must refuse (each is a real way for a bug or an attacker to get a malformed key past a loose pattern). */
const nearMisses = (kind: string, u: string): [string, string][] => [
  ["an upper-case uuid", `${kind}:${u.toUpperCase()}`],
  ["trailing text", `${kind}:${u}x`],
  ["a trailing space", `${kind}:${u} `],
  ["a trailing newline", `${kind}:${u}\n`],
  ["a leading space", ` ${kind}:${u}`],
  ["a leading newline", `\n${kind}:${u}`],
  ["two keys", `${kind}:${u},${kind}:${u}`],
  ["a uuid without dashes", `${kind}:${u.replace(/-/g, "")}`],
  ["a short uuid", `${kind}:${u.slice(0, -1)}`],
  ["a long uuid", `${kind}:${u}0`],
  ["a uuid in braces", `${kind}:{${u}}`],
  ["a second segment", `${kind}:${u}:x`],
  ["an upper-case kind", `${kind.toUpperCase()}:${u}`],
  ["dashes for the underscores", `${kind.replace(/_/g, "-")}:${u}`],
  ["a longer kind", `${kind}_x:${u}`],
  ["a kind with a prefix", `x_${kind}:${u}`],
  ["a text id", `${kind}:not-a-uuid`],
  ["no id", `${kind}:`],
  ["no colon", `${kind}${u}`],
];
/** Kinds that are in no list. Several are names this very phase could be mistaken for. */
const UNKNOWN_KINDS = [
  "company_updated", "linkedin", "linkedin_task_done", "linkedin_needs", "linkedin_connection", "linkedin_connected", "linkedin_message_delivered", "linkedin_needs_person_linkedin_connection_accepted",
  "follow_up", "research", "notification", "",
];

// =====================================================================================================================
// A and B. Data API and service role
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-016 phase E2: the replaced bell guard and the six CR-016 tables (live, Data API and service role)", () => {
  let h: Harness;
  let orgA = "";
  let orgB = "";
  let adminA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let loner: TestUser;
  let invited: TestUser;
  let removed: TestUser;
  let tables = false;
  let sixReady = false;
  let guardApplied = false;
  let before: Leaks | null = null;
  let n = 0;
  let counter = 0;

  const key = (kind = "research_finished"): string => `${kind}:${randomUUID()}`;
  const cursor = (org: string, user: string, over: Record<string, unknown> = {}) => ({ org_id: org, user_id: user, read_all_at: new Date().toISOString(), ...over });
  const readRow = (org: string, user: string, over: Record<string, unknown> = {}) => ({ org_id: org, user_id: user, event_key: key(), event_at: new Date(Date.now() - ++n * 1000).toISOString(), ...over });
  const insC = (row: Record<string, unknown>): Promise<HttpResult> => h.service("POST", "/notification_cursors", row, "return=representation");
  const insR = (row: Record<string, unknown>): Promise<HttpResult> => h.service("POST", "/notification_reads", row, "return=representation");
  const at = (org: string, user: string, k: string): string => `org_id=eq.${org}&user_id=eq.${user}&event_key=eq.${encodeURIComponent(k)}`;
  const patchR = (org: string, user: string, k: string, patch: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/notification_reads?${at(org, user, k)}`, patch, "return=representation");
  const count = async (table: string, query: string): Promise<number> => ((await h.service("GET", `/${table}?select=org_id&${query}`)).json as unknown[]).length;
  /** A refusal of the guard: a check violation (23514, HTTP 400) that says which rule fired. */
  const refused = (r: HttpResult, why: string, rule: RegExp): void => {
    expect(r.status, `${why}: must be refused (HTTP ${r.status}: ${r.text.slice(0, 200)})`).toBe(400);
    expect((r.json as { code?: string } | null)?.code, `${why}: a check violation (${r.text.slice(0, 200)})`).toBe("23514");
    expect(r.text, `${why}: the refusal names its rule`).toMatch(rule);
  };
  /** An accepted write (201 for an insert, 200 for an update with a representation). */
  const accepted = (r: HttpResult, why: string, status: 200 | 201): void => expect(r.status, `${why}: ${r.text.slice(0, 200)}`).toBe(status);
  /** Fails (never skips) with the name of the migration when the replaced guard is not in force: an old guard refuses the two new kinds. */
  const needGuard = (): void =>
    expect(guardApplied, `the bell guard of CR-016 phase E2 is NOT applied: a read mark of kind linkedin_needs_person or linkedin_connection_accepted was refused. Apply supabase/migrations/${MIGRATION} (after the owner's yes) and run this file again`).toBe(true);
  const rowsOf = async (user: string, k: string): Promise<number> => count("notification_reads", at(orgA, user, k));

  beforeAll(async () => {
    h = createHarness(live!, { appBase: null });
    tables = (await h.service("GET", "/notification_cursors?select=org_id&limit=1")).status === 200 && (await h.service("GET", "/notification_reads?select=org_id&limit=1")).status === 200;
    sixReady = (await h.service("GET", "/linkedin_tasks?select=id&limit=1")).status === 200 && (await h.service("GET", "/outreach_contacts?select=id&limit=1")).status === 200;
    if (!tables) console.warn("[rls-cr016-e2] the notification tables were not found: group A SKIPS");
    if (!sixReady) console.warn("[rls-cr016-e2] the CR-016 tables were not found: group B SKIPS (apply supabase/migrations/20261215150000 and 20261215170000)");
    if (sixReady) before = await leakCounts(h); // before this file makes anything: the organizations it makes are removed again
    orgA = (await h.createTestOrg("c16e2a")).id;
    orgB = (await h.createTestOrg("c16e2b")).id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA, ["researcher"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    loner = await h.createTestUser(null, ["researcher"]); // no membership anywhere
    invited = await h.createTestUser(null, ["researcher"]);
    await h.addMembership(orgA, invited, ["researcher"], "invited");
    removed = await h.createTestUser(orgA, ["researcher"]);
    await h.service("PATCH", `/memberships?org_id=eq.${orgA}&user_id=eq.${removed.id}`, { status: "removed" });
    if (tables) {
      // the probes: the replaced guard accepts a key of the new kind for an active member (the old one refuses it)
      const probe = await insR(readRow(orgA, adminA.user.id, { event_key: key("linkedin_connection_accepted") }));
      guardApplied = probe.status === 201;
      if (!guardApplied) console.warn(`[rls-cr016-e2] a linkedin_connection_accepted key was refused (HTTP ${probe.status}: ${probe.text.slice(0, 140)}): the group A cases FAIL until ${MIGRATION} is applied`);
    }
  }, 300_000);
  afterAll(async () => {
    try {
      if (sixReady) await deletePairingFailures();
    } finally {
      await h?.cleanup();
    }
    if (h && before) {
      const after = await leakCounts(h);
      expect({ ...after, failures: 0 }, "a run leaves no CR-016 row behind").toEqual({ ...before, failures: 0 });
    }
  }, 300_000);

  // ===================================================================================================================
  // A. The replaced guard
  // ===================================================================================================================
  describe("A. the replaced guard of the bell's read marks", () => {
    it("all twelve kinds are accepted on INSERT for an active member (the live list is the contract's list), the stored key is exactly the one written, and nothing else was changed by the migration: a Researcher is accepted too", async (ctx) => {
      if (!tables) return ctx.skip();
      expect([...GUARD_KINDS], "the live list is the contract's list").toEqual([...NOTIFICATION_KINDS]);
      needGuard();
      for (const user of [adminA.user.id, researcherA.user.id]) {
        for (const kind of GUARD_KINDS) {
          const k = key(kind);
          expect(NotificationKey.safeParse(k).success, `${k.slice(0, 40)}... is a key of the contract`).toBe(true);
          const r = await insR(readRow(orgA, user, { event_key: k }));
          const hint = NEW_KINDS.includes(kind as (typeof NEW_KINDS)[number]) ? ` (is migration ${MIGRATION} applied?)` : "";
          accepted(r, `${kind} for ${user === adminA.user.id ? "an Admin" : "a Researcher"}${hint}`, 201);
          expect(await rowsOf(user, k), `${kind}: the stored key is exactly the one written`).toBe(1);
        }
      }
    }, T);

    it("all twelve kinds are accepted on UPDATE: an existing read mark re-keyed to every kind is accepted (the trigger also runs on update), one row stays", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const own = readRow(orgA, adminA.user.id);
      accepted(await insR(own), "the first mark", 201);
      let current = own.event_key as string;
      for (const kind of GUARD_KINDS) {
        const to = key(kind);
        accepted(await patchR(orgA, adminA.user.id, current, { event_key: to }), `re-key to ${kind}`, 200);
        expect(await rowsOf(adminA.user.id, current), `${kind}: the old key is gone`).toBe(0);
        expect(await rowsOf(adminA.user.id, to), `${kind}: the new key is the only row`).toBe(1);
        current = to;
      }
    }, T);

    it("a kind that is in no list is refused on INSERT and on UPDATE, and nothing is stored or changed", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const own = readRow(orgA, adminA.user.id);
      accepted(await insR(own), "a mark to change", 201);
      const mine = (await h.service("GET", `/notification_reads?select=event_key&org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`)).json as unknown[];
      for (const kind of UNKNOWN_KINDS) {
        const k = `${kind}:${randomUUID()}`;
        refused(await insR(readRow(orgA, adminA.user.id, { event_key: k })), `insert of an unknown kind (${JSON.stringify(kind)})`, KEY_RULE);
        refused(await patchR(orgA, adminA.user.id, own.event_key as string, { event_key: k }), `update to an unknown kind (${JSON.stringify(kind)})`, KEY_RULE);
      }
      for (const [why, k] of [["no key", null], ["an empty key", ""], ["not a key", "probe:not-a-key"], ["a bare uuid", randomUUID()]] as const) {
        refused(await insR(readRow(orgA, adminA.user.id, { event_key: k })), `insert of ${why}`, KEY_RULE);
      }
      expect(await rowsOf(adminA.user.id, own.event_key as string), "the mark kept its key").toBe(1);
      expect(((await h.service("GET", `/notification_reads?select=event_key&org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`)).json as unknown[]).length, "no row was added by a refused insert").toBe(mine.length);
    }, T);

    it("for EVERY one of the twelve kinds the close misses of a key are refused on INSERT (a loose pattern would let some through), and nothing is stored", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const was = await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`);
      const u = randomUUID();
      const cases = GUARD_KINDS.flatMap((kind) => nearMisses(kind, u).map(([why, k]) => ({ kind, why, k })));
      expect(cases.length, "twelve kinds, nineteen misses each").toBe(GUARD_KINDS.length * 19);
      await inBatches(
        cases,
        async (c) => {
          const r = await insR(readRow(orgA, adminA.user.id, { event_key: c.k }));
          refused(r, `${c.kind}: ${c.why} (${JSON.stringify(c.k)})`, KEY_RULE);
        },
        6,
      );
      expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`), "not one of them was stored").toBe(was);
      // the control: the very same uuid with each kind written correctly is accepted (so the refusals above were about the key, not about the uuid or the person)
      for (const kind of GUARD_KINDS) accepted(await insR(readRow(orgA, adminA.user.id, { event_key: `${kind}:${u}` })), `${kind}: the same uuid, written correctly`, 201);
    }, T);

    it("for EVERY one of the twelve kinds the close misses are refused on UPDATE too, and the row keeps its key", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const u = randomUUID();
      for (const kind of GUARD_KINDS) {
        const own = readRow(orgA, researcherA.user.id, { event_key: key(kind) });
        accepted(await insR(own), `${kind}: a mark to change`, 201);
        const k0 = own.event_key as string;
        const misses = nearMisses(kind, u).filter(([why]) => ["an upper-case uuid", "trailing text", "a trailing newline", "a leading space", "two keys", "a short uuid", "a second segment", "an upper-case kind", "no id"].includes(why));
        await inBatches(misses, async ([why, k]) => refused(await patchR(orgA, researcherA.user.id, k0, { event_key: k }), `${kind}: update to ${why}`, KEY_RULE), 5);
        expect(await rowsOf(researcherA.user.id, k0), `${kind}: the row kept its key`).toBe(1);
        accepted(await patchR(orgA, researcherA.user.id, k0, { event_key: `${kind}:${u}` }), `${kind}: and a correct key is accepted afterwards`, 200);
      }
    }, T);

    it("a person who is not an ACTIVE member of the organization is refused for EVERY kind (a member of another organization, no membership, invited, removed, no such person), the same person in the wrong organization too", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const people: [string, string][] = [["a member of another organization", adminB.user.id], ["a person with no membership", loner.id], ["an invited member", invited.id], ["a removed member", removed.id], ["no such person", ZERO]];
      const cases = GUARD_KINDS.flatMap((kind) => people.map(([who, id]) => ({ kind, who, id })));
      await inBatches(cases, async (c) => refused(await insR(readRow(orgA, c.id, { event_key: key(c.kind) })), `${c.kind} for ${c.who}`, MEMBER_RULE), 6);
      for (const kind of GUARD_KINDS) refused(await insR(readRow(orgB, adminA.user.id, { event_key: key(kind) })), `${kind}: Organization A's Admin in Organization B`, MEMBER_RULE);
      refused(await insR(readRow(orgA, adminA.user.id, { org_id: null, event_key: key("linkedin_needs_person") })), "no organization", MEMBER_RULE);
      for (const id of [adminB.user.id, loner.id, invited.id, removed.id]) expect(await count("notification_reads", `org_id=eq.${orgA}&user_id=eq.${id}`), `nothing stored for ${id}`).toBe(0);
      expect(await count("notification_reads", `org_id=eq.${orgB}&user_id=eq.${adminA.user.id}`)).toBe(0);
      // the same people are refused for the "read all" cursor
      for (const [who, id] of people) refused(await insC(cursor(orgA, id)), `cursor: ${who}`, MEMBER_RULE);
      refused(await insC(cursor(orgB, adminA.user.id)), "cursor: Organization A's Admin in Organization B", MEMBER_RULE);
      expect(await count("notification_cursors", `org_id=eq.${orgB}&user_id=eq.${adminA.user.id}`)).toBe(0);
      for (const id of [loner.id, invited.id, removed.id]) expect(await count("notification_cursors", `org_id=eq.${orgA}&user_id=eq.${id}`)).toBe(0);
      // and an active member's cursor is still accepted, and may move its time
      accepted(await insC(cursor(orgA, adminA.user.id)), "the cursor of an active member", 201);
      accepted(await h.service("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${adminA.user.id}`, { read_all_at: new Date().toISOString() }, "return=representation"), "the cursor moves its time", 200);
    }, T);

    it("a person who stops being an active member cannot store another mark, for the new kinds as for the old ones (the rule is read when the row is written)", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const later = await h.createTestUser(orgA, ["researcher"]);
      for (const kind of GUARD_KINDS) accepted(await insR(readRow(orgA, later.id, { event_key: key(kind) })), `${kind}: while active`, 201);
      const held = readRow(orgA, later.id, { event_key: key("linkedin_needs_person") });
      accepted(await insR(held), "a mark to change", 201);
      accepted(await h.service("PATCH", `/memberships?org_id=eq.${orgA}&user_id=eq.${later.id}`, { status: "removed" }, "return=representation"), "the member is removed", 200);
      for (const kind of NEW_KINDS) refused(await insR(readRow(orgA, later.id, { event_key: key(kind) })), `${kind}: after the removal`, MEMBER_RULE);
      refused(await patchR(orgA, later.id, held.event_key as string, { event_key: key("linkedin_connection_accepted") }), "an update after the removal", MEMBER_RULE);
      refused(await insC(cursor(orgA, later.id)), "a cursor after the removal", MEMBER_RULE);
    }, T);

    it("a row never moves to another person or organization, whatever its kind, even for the server; the cursor neither; a bad key is refused in the same update", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      for (const kind of GUARD_KINDS) {
        const own = readRow(orgA, adminA.user.id, { event_key: key(kind) });
        accepted(await insR(own), `${kind}: a mark`, 201);
        const k = own.event_key as string;
        refused(await patchR(orgA, adminA.user.id, k, { user_id: researcherA.user.id }), `${kind}: to a teammate`, MOVE_RULE);
        refused(await patchR(orgA, adminA.user.id, k, { org_id: orgB, user_id: adminB.user.id }), `${kind}: to Organization B`, MOVE_RULE);
        refused(await patchR(orgA, adminA.user.id, k, { user_id: loner.id }), `${kind}: to a person with no membership`, MOVE_RULE);
        refused(await patchR(orgA, adminA.user.id, k, { event_key: "not-a-key" }), `${kind}: to a bad key`, KEY_RULE);
        expect(await rowsOf(adminA.user.id, k), `${kind}: the mark is where it was`).toBe(1);
        expect(await rowsOf(researcherA.user.id, k), `${kind}: not at the teammate`).toBe(0);
      }
      await insC(cursor(orgA, researcherA.user.id));
      refused(await h.service("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`, { user_id: adminA.user.id }, "return=representation"), "the cursor to a teammate", MOVE_RULE);
      refused(await h.service("PATCH", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`, { org_id: orgB, user_id: adminB.user.id }, "return=representation"), "the cursor to Organization B", MOVE_RULE);
    }, T);

    it("no user session (and no anonymous caller) can read, write or delete read state, the new kinds included; the server cannot delete a cursor (no DELETE grant) but can prune marks", async (ctx) => {
      if (!tables) return ctx.skip();
      needGuard();
      const mark = readRow(orgA, researcherA.user.id, { event_key: key("linkedin_needs_person") });
      accepted(await insR(mark), "a mark of the new kind", 201);
      const k = mark.event_key as string;
      const anon = h.clientFor(adminA.user, { accessToken: null });
      for (const [who, c] of [["Admin", adminA], ["Researcher (the owner of the mark)", researcherA], ["Admin of another organization", adminB], ["anonymous", anon]] as [string, TestClient][]) {
        for (const t of TABLES) {
          const r = await c.rest("GET", `/${t}?select=*`);
          expect(r.status === 200 && Array.isArray(r.json) ? r.json.length : 0, `${who} reads ${t}`).toBe(0);
        }
        const w = await c.rest("POST", "/notification_reads", readRow(orgA, researcherA.user.id, { event_key: key("linkedin_connection_accepted") }), "return=representation");
        expect(w.status, `${who} inserts a mark: ${w.text.slice(0, 120)}`).toBeGreaterThanOrEqual(400);
        const p = await c.rest("PATCH", `/notification_reads?${at(orgA, researcherA.user.id, k)}`, { event_key: key("linkedin_connection_accepted") }, "return=representation");
        expect(p.status < 300 && Array.isArray(p.json) ? p.json.length : 0, `${who} updates a mark`).toBe(0);
        const d = await c.rest("DELETE", `/notification_reads?${at(orgA, researcherA.user.id, k)}`, undefined, "return=representation");
        expect(d.status < 300 && Array.isArray(d.json) ? d.json.length : 0, `${who} deletes a mark`).toBe(0);
      }
      expect(await rowsOf(researcherA.user.id, k), "the mark is still there, with its key").toBe(1);
      await insC(cursor(orgA, researcherA.user.id)); // may exist already (409): the cursor is there either way
      const delCursor = await h.service("DELETE", `/notification_cursors?org_id=eq.${orgA}&user_id=eq.${researcherA.user.id}`, undefined, "return=representation");
      expect(delCursor.status, "no DELETE grant on notification_cursors").toBeGreaterThanOrEqual(400);
      const prune = await h.service("DELETE", `/notification_reads?${at(orgA, researcherA.user.id, k)}`, undefined, "return=representation");
      expect(prune.status, `the server can prune marks: ${prune.text.slice(0, 120)}`).toBe(200);
    }, T);
  });

  // ===================================================================================================================
  // B. The six CR-016 tables stay closed
  // ===================================================================================================================
  describe("B. the six CR-016 tables stay closed to every user and to anonymous (one case per table)", () => {
    interface Seeds { companyId: string; contactId: string; deviceId: string; pairingId: string; taskId: string; failureId: string; secrets: string[] }
    let s: Seeds | null = null;
    const W = (org: string): Pick<M5World, "h" | "org"> => ({ h, org: { id: org, name: "" } });
    const idOf = (r: HttpResult): string => {
      const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
      if (!id) throw new Error(`no row returned: HTTP ${r.status} ${r.text.slice(0, 200)}`);
      return id;
    };
    const identities = (): [string, TestClient][] => [
      ["anonymous", h.clientFor(adminA.user, { accessToken: null })],
      ["Admin of the same organization", adminA],
      ["Researcher of the same organization", researcherA],
      ["Admin of the other organization", adminB],
    ];
    const nothingRead = (r: HttpResult, label: string, secrets: string[]): void => {
      if (r.status === 200) expect(Array.isArray(r.json) ? (r.json as unknown[]).length : -1, `${label}: HTTP 200 must be an empty list (${r.text.slice(0, 160)})`).toBe(0);
      else expect([401, 403, 404], `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toContain(r.status);
      for (const secret of secrets) expect(r.text, `${label}: no seeded value in the answer`).not.toContain(secret);
    };
    const writeDenied = (r: HttpResult, label: string, secrets: string[]): void => {
      if (r.status < 300) expect(r.text === "" || (Array.isArray(r.json) && (r.json as unknown[]).length === 0), `${label}: a success must have changed no row (${r.text.slice(0, 160)})`).toBe(true);
      for (const secret of secrets) expect(r.text, `${label}: no seeded value in the answer`).not.toContain(secret);
    };
    const snapshot = async (): Promise<string> => {
      const parts: unknown[] = [];
      for (const t of ["outreach_contacts", "companion_devices", "companion_pairings", "linkedin_tasks"]) parts.push(await h.readAdmin(t, `select=*&org_id=in.(${orgA},${orgB})&order=id`));
      parts.push(await h.readAdmin("linkedin_settings", `select=*&org_id=in.(${orgA},${orgB})&order=org_id`));
      parts.push(((await h.service("GET", "/companion_pairing_failures?select=id")).json as unknown[]).length);
      return JSON.stringify(parts);
    };

    beforeAll(async () => {
      if (!sixReady) return;
      const name = `c16e2 ${h.runId}-${++counter}`;
      const companyId = idOf(await h.service("POST", "/companies", { org_id: orgA, name, domain_normalized: `${name.replace(/[^a-z0-9]/gi, "")}.example`.toLowerCase(), country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation"));
      const k = await seedContact(W(orgA), companyId, "rls-e2", { state: "REQUEST_QUEUED" });
      const deviceId = await seedDevice(W(orgA));
      const pairing = await h.seed<{ id: string }>("companion_pairings", { org_id: orgA, code_hash: sha256(`pair-e2-${h.runId}`), expires_at: isoIn(5 * MINUTE) });
      await h.seed("linkedin_settings", { org_id: orgA, enabled: false });
      const taskId = await seedTask(W(orgA), { kind: "CONNECT", companyId, contactId: k.id });
      const failureId = idOf(await h.service("POST", "/companion_pairing_failures", {}, "return=representation"));
      s = { companyId, contactId: k.id, deviceId, pairingId: pairing.id, taskId, failureId, secrets: [k.name, k.slug, k.id, deviceId, pairing.id, taskId] };
    }, T);

    interface Spec { table: (typeof SIX_TABLES)[number]; filter: string; insert: Record<string, unknown>; patch: Record<string, unknown> }
    const specs = (seed: Seeds): Spec[] => [
      { table: "outreach_contacts", filter: `id=eq.${seed.contactId}`, insert: { org_id: orgA, company_id: seed.companyId, name: "Zqmark insert", profile_url: `https://www.linkedin.com/in/zq-e2-insert-${h.runId}` }, patch: { name: "Zqmark changed" } },
      { table: "companion_devices", filter: `id=eq.${seed.deviceId}`, insert: { org_id: orgA, label: "Zq insert", token_hash: sha256(randomUUID()) }, patch: { label: "Zq changed", revoked_at: new Date().toISOString() } },
      { table: "companion_pairings", filter: `id=eq.${seed.pairingId}`, insert: { org_id: orgA, code_hash: sha256(randomUUID()), expires_at: isoIn(5 * MINUTE) }, patch: { used_at: new Date().toISOString() } },
      { table: "companion_pairing_failures", filter: `id=eq.${seed.failureId}`, insert: {}, patch: { failed_at: new Date().toISOString() } },
      { table: "linkedin_settings", filter: `org_id=eq.${orgA}`, insert: { org_id: orgB, enabled: true }, patch: { enabled: true, kill_switch: false } },
      { table: "linkedin_tasks", filter: `id=eq.${seed.taskId}`, insert: { org_id: orgA, kind: "CONNECT", state: "QUEUED", company_id: seed.companyId, contact_id: seed.contactId }, patch: { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: new Date().toISOString() } },
    ];

    for (const table of SIX_TABLES) {
      it(`${table}: SELECT, INSERT, UPDATE and DELETE by anonymous, an Admin and a Researcher of the organization and an Admin of the other organization read nothing and change nothing`, async (ctx) => {
        if (!sixReady || !s) return ctx.skip();
        const spec = specs(s).find((x) => x.table === table)!;
        expect(await h.readAdmin(table, `select=*&${spec.filter}`), `${table}: the seeded row is there for the secret key (so an empty answer below means something)`).toHaveLength(1);
        const was = await snapshot();
        for (const [who, c] of identities()) {
          nothingRead(await c.rest("GET", `/${table}?select=*`), `${who} lists ${table}`, s.secrets);
          nothingRead(await c.rest("GET", `/${table}?select=*&${spec.filter}`), `${who} reads one ${table} row`, s.secrets);
          nothingRead(await c.rest("GET", `/${table}?select=${table === "linkedin_settings" ? "org_id" : "id"}&limit=1`), `${who} reads ids of ${table}`, s.secrets);
          writeDenied(await c.rest("POST", `/${table}`, spec.insert, "return=representation"), `${who} inserts into ${table}`, s.secrets);
          writeDenied(await c.rest("PATCH", `/${table}?${spec.filter}`, spec.patch, "return=representation"), `${who} updates ${table}`, s.secrets);
          writeDenied(await c.rest("DELETE", `/${table}?${spec.filter}`, undefined, "return=representation"), `${who} deletes from ${table}`, s.secrets);
        }
        expect(await snapshot(), `${table}: every table is the same after`).toBe(was);
      }, T);
    }
  });
});

// =====================================================================================================================
// C. The catalog
// =====================================================================================================================
describe.skipIf(!!skipCatalog)("CR-016 phase E2: the catalog says what the migration promises (live, read-only SELECTs on pg_catalog)", () => {
  interface Fn {
    schema: string; proname: string; prosecdef: boolean; proconfig: string[] | null; lang: string; result: string; owner: string; table_owner: string | null; acl: string | null; src: string;
    anon: boolean; authenticated: boolean; service: boolean;
  }
  const fnRows = (): Promise<Fn[]> =>
    catalogQuery<Fn>(
      `select n.nspname as schema, p.proname, p.prosecdef, p.proconfig, l.lanname as lang, pg_get_function_result(p.oid) as result, pg_get_userbyid(p.proowner) as owner,
              (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = 'public.notification_reads'::regclass) as table_owner,
              p.proacl::text as acl, p.prosrc as src,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
        where p.proname = '${FUNCTION_NAME}'`,
    );

  it("the function exists once, in the private schema: SECURITY DEFINER, an empty search_path, plpgsql, returns trigger, owned by the owner of the bell tables, not executable by anon, authenticated or PUBLIC", async () => {
    const rows = await fnRows();
    expect(rows.map((r) => `${r.schema}.${r.proname}`), "one function of that name in the whole database (no copy in another schema, no overload)").toEqual([`private.${FUNCTION_NAME}`]);
    const f = rows[0];
    expect(f.prosecdef, "security definer (it reads memberships, which the API roles cannot)").toBe(true);
    expect((f.proconfig ?? []).join(","), "a fixed, EMPTY search_path").toMatch(/search_path=("")?$|search_path=""/);
    expect(f.lang).toBe("plpgsql");
    expect(f.result).toBe("trigger");
    expect(f.owner, "owned as before: by the owner of the bell tables").toBe(f.table_owner);
    expect(["anon", "authenticated", "service_role", "authenticator"], "not owned by an API role").not.toContain(f.owner);
    expect(f.anon, "not executable by anon").toBe(false);
    expect(f.authenticated, "not executable by authenticated").toBe(false);
    expect(f.acl ?? "", "no grant to PUBLIC (an empty grantee before the slash)").not.toMatch(/(^|[{,])=X\//);
  });

  it("the key pattern in the function lists exactly the contract's twelve kinds and accepts and refuses what the contract's NotificationKey does", async () => {
    const f = (await fnRows())[0];
    const pattern = /!~ '(\^[^']+\$)'/.exec(f.src)?.[1] ?? "";
    expect(pattern, "the key pattern is in the function body").not.toBe("");
    const kinds = /\^\(([^)]+)\)/.exec(pattern)?.[1].split("|") ?? [];
    expect([...kinds].sort(), "the kinds the live function lists are the contract's").toEqual([...NOTIFICATION_KINDS].sort());
    expect(kinds, "the earlier kinds keep their order and the newer ones are at the end").toEqual([...GUARD_KINDS]);
    const re = new RegExp(pattern);
    const u = "0a0a0a0a-0000-4000-8000-000000000001";
    const samples = [...GUARD_KINDS.flatMap((k) => [`${k}:${u}`, ...nearMisses(k, u).map(([, s]) => s)]), ...UNKNOWN_KINDS.map((k) => `${k}:${u}`), "", "x"];
    for (const sample of samples) expect(re.test(sample), JSON.stringify(sample)).toBe(NotificationKey.safeParse(sample).success);
    expect(re.test(`linkedin_needs_person:${u}`) && re.test(`linkedin_connection_accepted:${u}`), "the two LinkedIn kinds are accepted").toBe(true);
    // the rest of the body: a membership that is ACTIVE, the row never moves, every refusal a check violation
    expect(f.src).toMatch(/status = 'active'/);
    expect(f.src).toMatch(/from public\.memberships m/);
    expect(f.src).toMatch(/to_jsonb\(new\)/);
    expect(f.src).toMatch(/is distinct from v_old ->> 'org_id'/);
    const raises = f.src.match(/raise exception/gi) ?? [];
    expect(raises, "three refusals: moved, not a member, not a key").toHaveLength(3);
    expect((f.src.match(/using errcode = '23514'/g) ?? []).length, "every refusal is a check violation").toBe(raises.length);
  });

  it("both triggers exist on the right tables, are enabled, run BEFORE INSERT OR UPDATE FOR EACH ROW on the function, and no other trigger uses the function", async () => {
    const triggers = await catalogQuery<{ tgname: string; tbl: string; tgenabled: string; def: string; fn: string }>(
      `select t.tgname, c.relname as tbl, t.tgenabled, pg_get_triggerdef(t.oid) as def, (n.nspname || '.' || p.proname) as fn
         from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
        where not t.tgisinternal and p.proname = '${FUNCTION_NAME}'
        order by t.tgname`,
    );
    expect(
      triggers.map((t) => [t.tgname, t.tbl]),
      "exactly the two triggers use the function",
    ).toEqual([["notification_cursors_cr012_guard", "notification_cursors"], ["notification_reads_cr012_guard", "notification_reads"]]);
    for (const t of triggers) {
      expect(t.tgenabled, `${t.tgname} is enabled (O = origin)`).toBe("O");
      expect(t.fn).toBe(`private.${FUNCTION_NAME}`);
      expect(t.def, `${t.tgname}: BEFORE INSERT OR UPDATE ... FOR EACH ROW`).toMatch(new RegExp(`BEFORE INSERT OR UPDATE ON public\\.${t.tbl} FOR EACH ROW EXECUTE (FUNCTION|PROCEDURE) private\\.${FUNCTION_NAME}\\(\\)$`));
    }
  });

  it("the two bell tables keep row security, have no policy, give anon and authenticated no privilege, and give the service role what the CR-012 migration gave it (no DELETE on the cursors)", async () => {
    const BOTH = TABLES.map((t) => `'${t}'`).join(", ");
    const rls = await catalogQuery<{ relname: string; relrowsecurity: boolean }>(`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in (${BOTH})`);
    expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const r of rls) expect(r.relrowsecurity, `${r.relname}: row security on`).toBe(true);
    const policies = await catalogQuery<{ n: string }>(`select tablename || '.' || policyname as n from pg_policies where schemaname = 'public' and tablename in (${BOTH})`);
    expect(policies.map((p) => p.n), "no policy: deny by default").toEqual([]);
    const rows = await catalogQuery<{ t: string; priv: string; anon: boolean; authenticated: boolean; service: boolean }>(
      `select t.t, p.priv,
              has_table_privilege('anon', 'public.' || t.t, p.priv) as anon,
              has_table_privilege('authenticated', 'public.' || t.t, p.priv) as authenticated,
              has_table_privilege('service_role', 'public.' || t.t, p.priv) as service
         from (values ${TABLES.map((t) => `('${t}')`).join(", ")}) as t(t)
         cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) as p(priv)`,
    );
    const expected: Record<string, string[]> = { notification_cursors: ["SELECT", "INSERT", "UPDATE"], notification_reads: ["SELECT", "INSERT", "UPDATE", "DELETE"] };
    for (const r of rows) {
      expect(r.anon, `anon ${r.priv} on ${r.t}`).toBe(false);
      expect(r.authenticated, `authenticated ${r.priv} on ${r.t}`).toBe(false);
      expect(r.service, `service_role ${r.priv} on ${r.t}`).toBe(expected[r.t].includes(r.priv));
    }
  });
});
