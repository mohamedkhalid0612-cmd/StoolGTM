/**
 * LIVE tests for the database half of CR-018 phases F2 to F4, the Autopilot's people search, reading of replies and answers (project-docs/cr018-kickoff.md). Migrations 20261217010000 to
 * 20261217050100 (eleven files, applied) and the retention fix 20261217060000 (written after the review; the one case that depends on it adapts to what the database has and says which). Pattern and
 * skip rules of tests/security/rls-cr018-live.test.ts. WS-SEC. WRITTEN, NOT RUN by its author (no database may be touched by the author): the coordinator runs this file against the development
 * database (it needs NO running app and no server on any port). Offline counterparts: tests/security/sql-policies-cr018-f2.test.ts, -f3, -f4 and -f24-sweep, and safety-scan-cr018-f24.test.ts.
 *
 * NEEDS: the three Supabase variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, loaded by node from .env). No APP_BASE_URL, no M5_READY, no tick secret.
 * Without the three variables the whole file SKIPS with a printed reason. With them but WITHOUT the migrations the file FAILS in beforeAll and names the migration (a skip would hide it).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/rls-cr018-f24-live.test.ts --no-file-parallelism
 *
 *   A. "replies stays closed": RLS on, no policy, privileges only for the server role. Nobody signed in, and a person of every role of this organization or another, reads none of the rows (not even
 *      through a join from a table they may read) and cannot insert, update or delete one; the server role reads, inserts and updates but has NO delete grant. The guard functions and the claim
 *      function are not callable by an API role (and a refused claim changes nothing).
 *   B. "contacts": `source` (person by default, companion_search only with no `added_by`, no other value, never changed), `do_not_contact` (a stop is never lifted), `thread_closed_at` and
 *      `reply_checked_at` (a new contact has none; they only move forward; another profile link forgets them).
 *   C. "tasks": FIND_CONTACTS (no contact, queued, a company of its own organization, one open search per company) and CHECK_REPLY (a contact of its organization and company, queued, never for a
 *      contact who asked to be left alone or whose conversation is closed, one open read per contact); every other kind still needs its contact; the kind and the contact never change.
 *   D. "settings and ceilings": the three LinkedIn limits and their ranges, the three Autopilot switches (answering needs reading), the booking link check (the database is the last line of defence
 *      behind `normalizeBookingLink`), the thirteen counter metrics, the REPLY decision kind and the thirteen hold reasons of the contract.
 *   E. "the replies guard": a new reply starts NEW and belongs to its own organization, company, contact and message; identity, text, retention time, attempts, state moves (every pair, against the
 *      contract's REPLY_TRANSITIONS), class, hand-over reasons and answer draft follow the rules.
 *   F. "the answer drafts guard" (sequence 3): who and what an answer may name, one answer per reply, and every refusal of the Autopilot's approval of an answer (answering off, no booking link, off or
 *      paused, a hand-over reason, a closed conversation, Germany, a blocked company, the fifth answer of a conversation); a person is not held to the Autopilot's limits but to the stop of a contact.
 *   G. "the outreach outcome guard": the system sets only REPLIED or MEETING, with no person, never lowers a meeting, a person's outcome needs its person, the source is person or autopilot.
 *   H. "the bell guard": every notification kind of the contract is accepted (reply_needs_you and meeting_booked among them), a made-up kind or a malformed key is refused, the person must be an
 *      active member of the organization, a read mark never moves to another person.
 *
 * Everything this file makes is a `test_` organization and `qa-...@qa.example` users; the harness removes them (everything cascades from the organization; the last case proves it for replies).
 * ASSUMPTIONS (an unverifiable one is a TEST fault if it fails; the message says which):
 *   - PostgREST answers a check violation as HTTP 400 with `code` 23514, a unique violation as 409 with 23505 and a foreign key violation as 409 with 23503 (the pattern of every other CR file);
 *   - the refusal text of a guard is the exact sentence of the migration (a rule is named in each case; a change of wording needs a change here);
 *   - a missing privilege answers HTTP 401 or 403 (never 200); a missing policy answers 200 with an empty list or 401/403; a function of the `private` schema is not exposed (4xx);
 *   - the companies table accepts the statuses RESEARCHED and SUPPRESSED, and the country DE (the F1 suite uses all three);
 *   - NOT covered here because the tables decide it, not the guards: an answer for a company with a blank country (the sentence is in the migration; see the offline sweep).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTOPILOT_HOLD_REASONS } from "../../lib/contracts/autopilot";
import { normalizeBookingLink } from "../../lib/contracts/meetings";
import { NOTIFICATION_KINDS } from "../../lib/contracts/notifications";
import { HAND_OVER_REASONS, REPLY_CLASSES, REPLY_STATES, REPLY_TRANSITIONS, type ReplyState } from "../../lib/contracts/replies";
import { announceSkip, live, skipReason } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { DAY_MS, HOUR, isoOffset, makeSeeder, sha256Hex, type Seeder } from "../support/cr018-f24-live";

const skipDb = skipReason(false);
announceSkip("rls-cr018-f24-live (replies, contact source and stop, FIND_CONTACTS and CHECK_REPLY, settings, reply guards, answer drafts, outcome source, bell keys)", skipDb);

const T = 600_000;
const MIGRATIONS = "20261217010000 to 20261217050100 (the eleven CR-018 F2 to F4 files)";
const LINK = "https://cal.com/me/intro";
const NOW = (): string => new Date().toISOString();
const GUARD_FUNCTIONS = ["cr018_check_replies", "cr018_check_outreach_contacts", "cr016_check_linkedin_tasks", "cr015_check_outreach_messages", "cr012_check_notification_owner", "m5_check_drafts"] as const;

describe.skipIf(!!skipDb)("CR-018 phases F2 to F4: replies, contacts, tasks, settings, answers, outcomes and the bell (live, Data API and service role)", () => {
  let h: Harness;
  let s: Seeder;
  let orgA = ""; // the closed-table cases and the contact and task cases
  let orgB = ""; // "another organization"
  let orgG = ""; // the guards: replies, answers, outcomes, bell
  let orgS = ""; // settings, counters, decisions
  let adminA: TestClient;
  let reviewerA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let reviewerG: TestClient;
  let stranger: TestClient; // a person with no membership anywhere
  let anon: TestClient;
  let mark = "";
  const orgIds: string[] = [];

  /** A refusal of the database: HTTP 400 for a check violation, 409 for a unique or foreign key violation, the code, and the rule it names. */
  const refused = (r: HttpResult, why: string, rule?: RegExp, code = "23514"): void => {
    expect(r.status, `${why}: must be refused (HTTP ${r.status}: ${r.text.slice(0, 240)}). Are the CR-018 migrations applied (${MIGRATIONS})?`).toBe(code === "23514" || code === "23502" ? 400 : 409);
    expect((r.json as { code?: string } | null)?.code, `${why}: error code (${r.text.slice(0, 240)})`).toBe(code);
    if (rule) expect(r.text, `${why}: the refusal names its rule`).toMatch(rule);
    // a guard (trigger) refuses with a fixed sentence and no DETAIL: it never holds a row value. (A CHECK constraint's refusal carries the failing row in its `details`, which is Postgres' own text: the server
    // only reads the error CODE of a failed query, lib/server/reply-store.ts `fail`, and the Data API is closed to every caller who could see it.)
    const details = (r.json as { details?: string | null } | null)?.details;
    if (!details) expect(r.text, `${why}: the refusal of a guard never holds reply text`).not.toContain(mark);
  };
  const allowed = (r: HttpResult, why: string): void => {
    expect(r.status, `${why}: must be accepted (HTTP ${r.status}: ${r.text.slice(0, 240)})`).toBeLessThan(300);
  };
  const rowsOf = (r: HttpResult): Record<string, unknown>[] => (Array.isArray(r.json) ? (r.json as Record<string, unknown>[]) : []);
  /** A read that gives nothing: a permission error or an empty list, and none of the secrets. */
  const nothingRead = (r: HttpResult, label: string, secrets: readonly string[]): void => {
    if (r.status === 200) expect(rowsOf(r).length, `${label}: ${r.text.slice(0, 200)}`).toBe(0);
    else expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
    for (const secret of secrets) expect(r.text, `${label} leaked a value`).not.toContain(secret);
  };
  /** A write that was not done: a permission error (4xx), or a success answer with no row in it. */
  const notWritten = (r: HttpResult, label: string, secrets: readonly string[]): void => {
    if (r.status < 400) expect(rowsOf(r).length, `${label}: HTTP ${r.status} must not return or change a row (${r.text.slice(0, 200)})`).toBe(0);
    else expect(r.status, `${label}: HTTP ${r.status}`).toBeLessThan(500);
    for (const secret of secrets) expect(r.text, `${label} leaked a value`).not.toContain(secret);
  };
  const makeOrg = async (prefix: string): Promise<string> => {
    const org = await h.createTestOrg(prefix);
    orgIds.push(org.id);
    return org.id;
  };
  /** The person's own row set by the server: a guarded PATCH of one row of a table with an `id`. */
  const patchOf = (table: string, org: string, id: string, body: Record<string, unknown>): Promise<HttpResult> => s.patch(table, org, id, body);
  const settingsPatch = (org: string, body: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/autopilot_settings?org_id=eq.${org}`, body, "return=representation");
  const autopilotRow = (org: string, over: Record<string, unknown> = {}): Promise<unknown> =>
    h.seed("autopilot_settings", { org_id: org, enabled: false, min_band: "HIGH", discovery_runs_per_day: 0, companies_per_day: 5, follow_up_after_days: 5, paused: false, pause_reason: null, paused_at: null, ...over });

  beforeAll(async () => {
    h = createHarness(live!, { appBase: null });
    mark = `ZXF24${h.runId.replace(/[^a-z0-9]/gi, "")}`;
    s = makeSeeder(h, mark);
    orgA = await makeOrg("f24a");
    orgB = await makeOrg("f24b");
    orgG = await makeOrg("f24g");
    orgS = await makeOrg("f24s");
    const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]): Promise<TestClient> => h.clientFor(await h.createTestUser(org, roles));
    adminA = await mk(orgA, ["admin"]);
    reviewerA = await mk(orgA, ["reviewer"]);
    researcherA = await mk(orgA, ["researcher"]);
    adminB = await mk(orgB, ["admin"]);
    reviewerG = await mk(orgG, ["reviewer"]);
    stranger = h.clientFor(await h.createTestUser(null, ["reviewer"]));
    anon = h.clientFor(adminA.user, { accessToken: null });
    // the migrations must be there: a missing one is a FAILURE that names it, not a skip
    const probes: [string, string, string][] = [
      ["replies", "id", "20261217030000 (the replies table)"],
      ["outreach_contacts", "source,do_not_contact,thread_closed_at,reply_checked_at", "20261217010000 (contact source and stop)"],
      ["linkedin_settings", "search_daily,search_hourly,reply_check_daily", "20261217021000 (search limits)"],
      ["autopilot_settings", "find_contacts,read_replies,answer_replies,booking_link", "20261217023000 (find and read switches)"],
      ["outreach_messages", "outcome_source", "20261217030200 (outcome source)"],
      ["drafts", "reply_to_id", "20261217050000 (answer drafts)"],
    ];
    for (const [table, cols, migration] of probes) {
      const probe = await h.service("GET", `/${table}?select=${cols}&limit=1`);
      if (probe.status !== 200) throw new Error(`${table}.${cols} is not there (HTTP ${probe.status}): apply ${migration} first`);
    }
  }, T);

  // =================================================================================================================
  // A. replies stays closed
  // =================================================================================================================
  describe("A. replies is closed to every caller except the server", () => {
    it("replies: nobody signed in, or signed in as any role of any organization, reads, inserts, updates or deletes a row (RLS on, no policy, no grant)", async () => {
      const cA = await s.company(orgA);
      const kA = await s.contact(orgA, cA);
      const rA = await s.reply(orgA, cA, kA.id, { text: `Secret of A ${mark}` });
      const cB = await s.company(orgB);
      const kB = await s.contact(orgB, cB);
      const rB = await s.reply(orgB, cB, kB.id, { text: `Secret of B ${mark}` });
      const secrets = [mark, orgA, orgB, rA.id, rB.id, kA.id, kB.id, rA.text_hash];
      const table = (): Promise<unknown[]> => h.readAdmin("replies", `select=*&org_id=in.(${orgA},${orgB})&order=id.asc`);
      const before = await table();
      expect(before.length, "the rows seeded with the secret key are there").toBe(2);
      const callers: [string, TestClient][] = [["anonymous", anon], ["Admin of org A", adminA], ["Reviewer of org A", reviewerA], ["Researcher of org A", researcherA], ["Admin of org B", adminB], ["a person with no organization", stranger]];
      for (const [who, c] of callers) {
        nothingRead(await c.rest("GET", "/replies?select=*"), `${who}: list`, secrets);
        nothingRead(await c.rest("GET", `/replies?select=text&org_id=eq.${orgA}`), `${who}: the text of an organization`, secrets);
        nothingRead(await c.rest("GET", `/replies?select=id,hand_over,class&id=eq.${rA.id}`), `${who}: one row by id`, secrets);
        // what a valid insert, a valid update and a delete would look like, aimed at org A: a write that went through would show in the table
        notWritten(await c.rest("POST", "/replies", s.replyRow(orgA, cA, kA.id, { text: `Insert attempt ${mark} ${who}` }), "return=representation"), `${who}: insert`, secrets);
        notWritten(await c.rest("PATCH", `/replies?org_id=eq.${orgA}`, { classify_attempts: 3 }, "return=representation"), `${who}: update`, secrets);
        notWritten(await c.rest("DELETE", `/replies?org_id=eq.${orgA}`, undefined, "return=representation"), `${who}: delete`, secrets);
      }
      expect(await table(), "the table is exactly as it was").toEqual(before);
    }, T);

    it("a reply text is not readable through a table the person may read (a join to replies gives nothing and leaks no text)", async () => {
      const cA = await s.company(orgA);
      const kA = await s.contact(orgA, cA);
      const rA = await s.classified(orgA, cA, kA.id, { text: `Joined secret ${mark}` });
      const answer = await s.mustInsert("drafts", s.draftRow(orgA, cA, s.answerBody(rA.id)), "answer draft for a join probe");
      const probes = [
        `/companies?select=id,replies(text)&id=eq.${cA}`,
        `/drafts?select=id,replies!reply_to_id(text,text_hash,state)&id=eq.${answer}`,
        `/drafts?select=id,reply:reply_to_id(text)&id=eq.${answer}`,
        `/outreach_contacts?select=id,replies(text)&id=eq.${kA.id}`,
        "/replies?select=*,companies(*)",
      ];
      for (const [who, c] of [["anonymous", anon], ["Admin of org A", adminA], ["Reviewer of org A", reviewerA], ["Admin of org B", adminB], ["a person with no organization", stranger]] as [string, TestClient][]) {
        for (const path of probes) {
          const r = await c.rest("GET", path);
          expect(r.text, `${who}: ${path} leaked a reply value`).not.toContain(mark);
          expect(r.text, `${who}: ${path} leaked a reply value`).not.toContain(rA.text_hash);
          for (const row of rowsOf(r)) {
            const joined = (row.replies ?? row.reply) as unknown;
            const n = Array.isArray(joined) ? joined.length : joined ? 1 : 0;
            expect(n, `${who}: ${path} joined a reply`).toBe(0);
          }
        }
      }
    }, T);

    it("the server role reads, inserts and updates replies but has no delete grant (a reply leaves with its company, contact or organization)", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      const r = await s.reply(orgA, c, k.id);
      expect((await s.dbReply(orgA, r.id)).state, "the server role reads").toBe("NEW");
      allowed(await patchOf("replies", orgA, r.id, { classify_attempts: 1 }), "the server role updates");
      expect((await s.dbReply(orgA, r.id)).classify_attempts).toBe(1);
      const del = await h.service("DELETE", `/replies?org_id=eq.${orgA}&id=eq.${r.id}`);
      expect(del.status, `the server role has no delete grant (HTTP ${del.status}: ${del.text.slice(0, 160)}). This pins the current grants; a retention job that deletes needs a new grant and a change here`).toBeGreaterThanOrEqual(400);
      expect((await s.dbReply(orgA, r.id)).id, "the row is still there").toBe(r.id);
      // the row goes with its contact (a cascade, not a grant)
      const gone = await h.service("DELETE", `/outreach_contacts?org_id=eq.${orgA}&id=eq.${k.id}`);
      expect([200, 204], `the contact is deleted (HTTP ${gone.status}: ${gone.text.slice(0, 160)})`).toContain(gone.status);
      expect(await h.readAdmin("replies", `select=id&org_id=eq.${orgA}&id=eq.${r.id}`), "the reply went with its contact").toEqual([]);
    }, T);

    it("the guard functions are not callable by an API role, and a refused call of the claim function changes nothing", async () => {
      for (const name of GUARD_FUNCTIONS) {
        for (const [who, c] of [["anonymous", anon], ["Admin of org A", adminA], ["a person with no organization", stranger]] as [string, TestClient][]) {
          const r = await c.rest("POST", `/rpc/${name}`, {});
          expect(r.status, `${who}: ${name}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBeGreaterThanOrEqual(400);
          expect(r.status, `${who}: ${name}`).toBeLessThan(500);
        }
      }
      const company = await s.company(orgA);
      const taskId = await s.mustInsert("linkedin_tasks", { org_id: orgA, kind: "FIND_CONTACTS", state: "QUEUED", company_id: company, queued_by: null }, "a people search to claim");
      const device = await s.mustInsert("companion_devices", { org_id: orgA, label: `Zq device ${s.uuid().slice(0, 8)}`, token_hash: sha256Hex(s.uuid()) }, "a device");
      const args = { p_org_id: orgA, p_task_id: taskId, p_device_id: device, p_rehearse: false, p_now: NOW(), p_lease_seconds: 300 };
      for (const [who, c] of [["anonymous", anon], ["Admin of org A", adminA], ["Reviewer of org A", reviewerA], ["Admin of org B", adminB], ["a person with no organization", stranger]] as [string, TestClient][]) {
        const r = await c.rest("POST", "/rpc/linkedin_claim_task", args);
        expect(r.status, `${who}: linkedin_claim_task: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
        expect(r.status, who).toBeLessThan(500);
        expect(r.text, `${who}: no answer of the claim function is returned`).not.toMatch(/"ok"\s*:\s*true/);
      }
      const rows = await h.readAdmin<{ state: string; device_id: string | null; claimed_at: string | null; attempts: number }>("linkedin_tasks", `select=state,device_id,claimed_at,attempts&org_id=eq.${orgA}&id=eq.${taskId}`);
      expect(rows, "the task was not claimed by any refused call").toEqual([{ state: "QUEUED", device_id: null, claimed_at: null, attempts: 0 }]);
    }, T);
  });

  // =================================================================================================================
  // B. contacts: source, stop, closed conversation, read time
  // =================================================================================================================
  describe("B. contacts: where a contact came from, a stop, a closed conversation and the time of the last read", () => {
    it("a contact a person saved has the source person and no stop, no closed conversation and no read; a contact the search found has the source companion_search and no added_by", async () => {
      const c = await s.company(orgA);
      const person = await s.contact(orgA, c, { addedBy: adminA.user.id });
      expect([person.source, person.do_not_contact, person.thread_closed_at, person.reply_checked_at], "the defaults").toEqual(["person", false, null, null]);
      expect(person.added_by).toBe(adminA.user.id);
      const found = await s.contact(orgA, c, { source: "companion_search" });
      expect([found.source, found.added_by, found.do_not_contact], "found by the search").toEqual(["companion_search", null, false]);
      // an explicit person with no added_by (a contact imported by the system) is allowed too: the pair rule is only for companion_search
      allowed(await s.insert("outreach_contacts", s.contactRow(orgA, c, { source: "person" })), "source person with no added_by");
    }, T);

    it("a contact found by the search names no person (added_by must be empty), and the source is one of the two words", async () => {
      const c = await s.company(orgA);
      refused(await s.insert("outreach_contacts", s.contactRow(orgA, c, { source: "companion_search", addedBy: adminA.user.id })), "companion_search with a person as added_by", /outreach_contacts_source_added_by_chk/);
      for (const source of ["", "linkedin", "PERSON", "companion", "import", "companion_search "]) {
        refused(await s.insert("outreach_contacts", s.contactRow(orgA, c, { source })), `source ${JSON.stringify(source)}`, /a contact has a source of the list|outreach_contacts_source_chk/);
      }
      expect(await h.readAdmin("outreach_contacts", `select=id&org_id=eq.${orgA}&company_id=eq.${c}`), "nothing was stored").toEqual([]);
    }, T);

    it("a new contact cannot start with a stop, a closed conversation or a read time", async () => {
      const c = await s.company(orgA);
      for (const extra of [{ do_not_contact: true }, { thread_closed_at: NOW() }, { reply_checked_at: NOW() }]) {
        refused(await s.insert("outreach_contacts", s.contactRow(orgA, c, { extra })), `a new contact with ${Object.keys(extra)[0]}`, /a contact starts with no stop, no closed conversation and no read/);
      }
    }, T);

    it("the source never changes, in either direction", async () => {
      const c = await s.company(orgA);
      const person = await s.contact(orgA, c);
      const found = await s.contact(orgA, c, { source: "companion_search" });
      refused(await patchOf("outreach_contacts", orgA, person.id, { source: "companion_search" }), "person to companion_search", /contact field source cannot be changed/);
      refused(await patchOf("outreach_contacts", orgA, found.id, { source: "person" }), "companion_search to person", /contact field source cannot be changed/);
      expect((await h.readAdmin<{ source: string }>("outreach_contacts", `select=source&org_id=eq.${orgA}&id=in.(${person.id},${found.id})&order=source.asc`)).map((r) => r.source)).toEqual(["companion_search", "person"]);
    }, T);

    it("a stop is never lifted: do_not_contact can be set, kept, and never cleared", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      allowed(await patchOf("outreach_contacts", orgA, k.id, { do_not_contact: true }), "the stop is set");
      allowed(await patchOf("outreach_contacts", orgA, k.id, { do_not_contact: true }), "the stop is set again");
      refused(await patchOf("outreach_contacts", orgA, k.id, { do_not_contact: false }), "the stop is cleared", /a contact who asked to be left alone stays so/);
      // even a new profile link (another person) does not lift it: the row is the stop's own record
      refused(await patchOf("outreach_contacts", orgA, k.id, { do_not_contact: false, profile_url: `https://www.linkedin.com/in/zq-f24-new-${h.runId}`.toLowerCase().replace(/[^a-z0-9/:.-]/g, "-") }), "the stop is cleared with a new link", /a contact who asked to be left alone stays so/);
      expect((await h.readAdmin<{ do_not_contact: boolean }>("outreach_contacts", `select=do_not_contact&org_id=eq.${orgA}&id=eq.${k.id}`))[0]?.do_not_contact).toBe(true);
    }, T);

    it("a closed conversation is not opened again; the closing time may move, and a new profile link (another person) forgets the dates", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      allowed(await patchOf("outreach_contacts", orgA, k.id, { thread_closed_at: isoOffset(-2 * HOUR) }), "the conversation is closed");
      refused(await patchOf("outreach_contacts", orgA, k.id, { thread_closed_at: null }), "the conversation is opened again", /a closed conversation is not opened again/);
      allowed(await patchOf("outreach_contacts", orgA, k.id, { thread_closed_at: isoOffset(-HOUR) }), "the closing time is moved");
      const newUrl = `https://www.linkedin.com/in/zq-f24-other-${h.runId}`.toLowerCase().replace(/[^a-z0-9/:.-]/g, "-");
      allowed(await patchOf("outreach_contacts", orgA, k.id, { profile_url: newUrl, thread_closed_at: null, reply_checked_at: null }), "another profile link is another person: the dates are forgotten");
      const row = (await h.readAdmin<{ profile_url: string; thread_closed_at: string | null }>("outreach_contacts", `select=profile_url,thread_closed_at&org_id=eq.${orgA}&id=eq.${k.id}`))[0];
      expect([row?.profile_url, row?.thread_closed_at]).toEqual([newUrl, null]);
    }, T);

    it("the time of the last read only moves forward: it can be set, moved later, and never earlier or cleared", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      const t1 = isoOffset(-3 * HOUR);
      allowed(await patchOf("outreach_contacts", orgA, k.id, { reply_checked_at: t1 }), "the first read");
      allowed(await patchOf("outreach_contacts", orgA, k.id, { reply_checked_at: t1 }), "the same time again");
      refused(await patchOf("outreach_contacts", orgA, k.id, { reply_checked_at: isoOffset(-4 * HOUR) }), "an earlier read time", /the time of the last read only moves forward/);
      refused(await patchOf("outreach_contacts", orgA, k.id, { reply_checked_at: null }), "a cleared read time", /the time of the last read only moves forward/);
      allowed(await patchOf("outreach_contacts", orgA, k.id, { reply_checked_at: isoOffset(-HOUR) }), "a later read time");
    }, T);
  });

  // =================================================================================================================
  // C. tasks: FIND_CONTACTS and CHECK_REPLY
  // =================================================================================================================
  describe("C. tasks: FIND_CONTACTS and CHECK_REPLY", () => {
    const find = (org: string, companyId: string, over: Record<string, unknown> = {}): Promise<HttpResult> => s.insert("linkedin_tasks", { org_id: org, kind: "FIND_CONTACTS", state: "QUEUED", company_id: companyId, queued_by: null, ...over });
    const read = (org: string, companyId: string, contactId: string | null, over: Record<string, unknown> = {}): Promise<HttpResult> =>
      s.insert("linkedin_tasks", { org_id: org, kind: "CHECK_REPLY", state: "QUEUED", company_id: companyId, contact_id: contactId, queued_by: null, ...over });
    const cancel = (org: string, id: string): Promise<HttpResult> => patchOf("linkedin_tasks", org, id, { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: NOW() });

    it("a people search is queued for a company and has no contact; the contact, a waiting state, another organization's company and a company that does not exist are refused", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      const ok = await find(orgA, c);
      allowed(ok, "a people search for a company");
      const row = rowsOf(ok)[0] as { kind: string; state: string; contact_id: string | null; attempts: number };
      expect([row.kind, row.state, row.contact_id, row.attempts]).toEqual(["FIND_CONTACTS", "QUEUED", null, 0]);
      const c2 = await s.company(orgA);
      refused(await find(orgA, c2, { contact_id: k.id }), "a people search with a contact", /a people search has no contact/);
      refused(await find(orgA, c2, { state: "WAITING_FOR_CONNECTION" }), "a people search that waits", /a people search starts queued/);
      refused(await find(orgA, await s.company(orgB)), "a people search for another organization's company", /a people search must belong to a company of its own organization/);
      refused(await find(orgA, s.uuid()), "a people search for a company that does not exist", /a people search must belong to a company of its own organization/);
      refused(await find(orgA, c2, { state: "CLAIMED" }), "a people search that starts claimed", /a task starts QUEUED or WAITING_FOR_CONNECTION/);
      refused(await find(orgA, c2, { attempts: 1 }), "a people search that starts with an attempt", /a task starts with no attempt/);
    }, T);

    it("one open people search per company: a second is refused while the first is queued, another company is free, and a new one is accepted once the first ended", async () => {
      const c = await s.company(orgA);
      const other = await s.company(orgA);
      const first = s.idOf(await find(orgA, c));
      expect(first).not.toBeNull();
      refused(await find(orgA, c), "a second open search for the same company", /linkedin_tasks_open_find_key|duplicate key/, "23505");
      allowed(await find(orgA, other), "a search for another company");
      allowed(await cancel(orgA, first!), "the first search ends");
      allowed(await find(orgA, c), "a new search once the first ended");
    }, T);

    it("every other kind still needs its contact: with no contact the database refuses it", async () => {
      const c = await s.company(orgA);
      for (const kind of ["CONNECT", "CHECK_CONNECTION", "MESSAGE", "CHECK_REPLY"]) {
        refused(await s.insert("linkedin_tasks", { org_id: orgA, kind, state: "QUEUED", company_id: c, contact_id: null, queued_by: null }), `${kind} with no contact`, /a task must belong to a contact of its own organization and company/);
      }
      refused(await s.insert("linkedin_tasks", { org_id: orgA, kind: "SEARCH", state: "QUEUED", company_id: c, queued_by: null }), "a kind that does not exist", /./);
      expect(await h.readAdmin("linkedin_tasks", `select=id&org_id=eq.${orgA}&company_id=eq.${c}`), "nothing was stored").toEqual([]);
    }, T);

    it("the kind and the contact of a task never change (a search cannot become a read, and a search gets no contact later)", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      const id = s.idOf(await find(orgA, c))!;
      refused(await patchOf("linkedin_tasks", orgA, id, { kind: "CHECK_REPLY" }), "the kind changes", /task field kind cannot be changed/);
      refused(await patchOf("linkedin_tasks", orgA, id, { contact_id: k.id }), "a contact is added to a search", /task field contact_id cannot be changed/);
      expect((await h.readAdmin<{ kind: string; contact_id: string | null }>("linkedin_tasks", `select=kind,contact_id&org_id=eq.${orgA}&id=eq.${id}`))[0]).toEqual({ kind: "FIND_CONTACTS", contact_id: null });
    }, T);

    it("a conversation read is queued for a contact of its own organization and company, in any connection state; a waiting state is refused; one open read per contact", async () => {
      const c = await s.company(orgA);
      const k = await s.contact(orgA, c);
      const ok = await read(orgA, c, k.id);
      allowed(ok, "a conversation read for a contact who is not connected");
      expect(rowsOf(ok)[0]).toMatchObject({ kind: "CHECK_REPLY", state: "QUEUED", contact_id: k.id });
      refused(await read(orgA, c, k.id), "a second open read of the same contact", /linkedin_tasks_open_reply_key|duplicate key/, "23505");
      const k2 = await s.contact(orgA, c);
      refused(await read(orgA, c, k2.id, { state: "WAITING_FOR_CONNECTION" }), "a read that waits", /a conversation read starts queued/);
      const otherCompany = await s.company(orgA);
      refused(await read(orgA, otherCompany, k2.id), "a read for the contact of another company", /a task must belong to a contact of its own organization and company/);
      const kB = await s.contact(orgB, await s.company(orgB));
      refused(await read(orgA, c, kB.id), "a read for another organization's contact", /a task must belong to a contact of its own organization and company/);
      // after the open read ended, the next one is accepted
      allowed(await cancel(orgA, s.idOf(ok)!), "the first read ends");
      allowed(await read(orgA, c, k.id), "the next read of the same contact");
    }, T);

    it("a contact who asked to be left alone gets no task of any kind, and a closed conversation is not read again", async () => {
      const c = await s.company(orgA);
      const stopped = await s.contact(orgA, c);
      allowed(await patchOf("outreach_contacts", orgA, stopped.id, { do_not_contact: true }), "the stop is set");
      refused(await read(orgA, c, stopped.id), "a read for a contact with a stop", /a contact who asked to be left alone gets no task/);
      refused(await s.insert("linkedin_tasks", { org_id: orgA, kind: "CHECK_CONNECTION", state: "QUEUED", company_id: c, contact_id: stopped.id, queued_by: null }), "a check for a contact with a stop", /a contact who asked to be left alone gets no task/);
      const closed = await s.contact(orgA, c);
      allowed(await patchOf("outreach_contacts", orgA, closed.id, { thread_closed_at: isoOffset(-HOUR) }), "the conversation is closed");
      refused(await read(orgA, c, closed.id), "a read of a closed conversation", /a conversation that is closed is not read again/);
      expect(await h.readAdmin("linkedin_tasks", `select=id&org_id=eq.${orgA}&company_id=eq.${c}`), "nothing was queued").toEqual([]);
    }, T);
  });

  // =================================================================================================================
  // D. settings and ceilings
  // =================================================================================================================
  describe("D. settings and ceilings", () => {
    it("the LinkedIn limits for the search and the reading have their defaults and their ranges (search 0 to 30 a day and 0 to 6 an hour, reading 0 to 100 a day)", async () => {
      const row = await h.seed<{ search_daily: number; search_hourly: number; reply_check_daily: number }>("linkedin_settings", { org_id: orgS, enabled: false });
      expect([row.search_daily, row.search_hourly, row.reply_check_daily], "the defaults").toEqual([15, 3, 40]);
      const set = (body: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/linkedin_settings?org_id=eq.${orgS}`, body, "return=representation");
      allowed(await set({ search_daily: 30, search_hourly: 6, reply_check_daily: 100 }), "the upper ends");
      allowed(await set({ search_daily: 0, search_hourly: 0, reply_check_daily: 0 }), "the lower ends");
      for (const bad of [{ search_daily: 31 }, { search_daily: -1 }, { search_hourly: 7 }, { search_hourly: -1 }, { reply_check_daily: 101 }, { reply_check_daily: -1 }]) {
        refused(await set(bad), `${JSON.stringify(bad)} is out of range`, /violates check constraint|linkedin_settings/);
      }
      expect((await h.readAdmin<Record<string, number>>("linkedin_settings", `select=search_daily,search_hourly,reply_check_daily&org_id=eq.${orgS}`))[0], "the refused values were not stored").toEqual({ search_daily: 0, search_hourly: 0, reply_check_daily: 0 });
    }, T);

    it("the Autopilot switches default to off, and answering needs reading", async () => {
      const row = (await autopilotRow(orgS)) as { find_contacts: boolean; read_replies: boolean; answer_replies: boolean; booking_link: string | null };
      expect([row.find_contacts, row.read_replies, row.answer_replies, row.booking_link], "the defaults").toEqual([false, false, false, null]);
      refused(await settingsPatch(orgS, { answer_replies: true }), "answering on while reading is off", /autopilot_settings_answer_needs_read_chk/);
      allowed(await settingsPatch(orgS, { find_contacts: true, read_replies: true, answer_replies: true }), "all three on");
      refused(await settingsPatch(orgS, { read_replies: false }), "reading switched off while answering is on", /autopilot_settings_answer_needs_read_chk/);
      allowed(await settingsPatch(orgS, { answer_replies: false, read_replies: false }), "both off together");
      expect((await h.readAdmin<Record<string, boolean>>("autopilot_settings", `select=find_contacts,read_replies,answer_replies&org_id=eq.${orgS}`))[0]).toEqual({ find_contacts: true, read_replies: false, answer_replies: false });
    }, T);

    it("the booking link: a plain https address of at most 300 characters (a host name with a dot, no address, no user name, no port, no fragment, no space), or null; anything else is refused by the database", async () => {
      const good = [LINK, "https://calendly.com/a-b/30min?x=1&y=2", "https://cal.com", "https://cal.com/", "https://sub.cal.example.co.uk/x/y", `https://cal.com/${"a".repeat(284)}`, "https://cal.com/Mixed/Case%20Path"];
      for (const link of good) {
        expect(link.length, "the example itself is at most 300 characters").toBeLessThanOrEqual(300);
        allowed(await settingsPatch(orgS, { booking_link: link }), `accepted: ${link.slice(0, 60)}`);
      }
      expect(good[5]!.length, "the longest accepted example is exactly 300").toBe(300);
      const bad = [
        "", "http://cal.com/x", "ftp://cal.com/x", "javascript:alert(1)", "//cal.com/x", "cal.com/x", "https://cal.com/a b", "https://cal.com/a\tb", "https://cal.com/a\nb", "https://cal.com/x#frag", "https://127.0.0.1/x",
        "https://1.2.3.4", "https://10.0.0.1/", "https://cal/x", "https://user@cal.com/x", "https://user:pw@cal.com/x", "https://cal.com:8080/x", "https://Cal.com/x", "https://cal_x.com/x", "https://cal..com/x",
        "https://.cal.com/x", `https://cal.com/${"a".repeat(285)}`, "https://[::1]/x", "https://cal.com/\u0001",
      ];
      for (const link of bad) refused(await settingsPatch(orgS, { booking_link: link }), `refused: ${JSON.stringify(link.slice(0, 40))}`, /autopilot_settings_booking_link_chk/);
      allowed(await settingsPatch(orgS, { booking_link: null }), "the link is removed");
      expect((await h.readAdmin<{ booking_link: string | null }>("autopilot_settings", `select=booking_link&org_id=eq.${orgS}`))[0]?.booking_link).toBeNull();
    }, T);

    it("what normalizeBookingLink returns is a value the database takes (the server saves the normalized form)", async () => {
      for (const input of [LINK, "https://CAL.com/Me/Intro", "  https://cal.com/me  ", "https://cal.com:443/me", "https://sub.domain.example.co.uk/a/b/c", "https://calendly.com/a-b/30min", "https://cal.com?x=1"]) {
        const n = normalizeBookingLink(input);
        expect(n, `normalizeBookingLink(${JSON.stringify(input)})`).not.toBeNull();
        allowed(await settingsPatch(orgS, { booking_link: n }), `the database takes ${n}`);
      }
      await settingsPatch(orgS, { booking_link: null });
    }, T);

    // Once a known gap: normalizeBookingLink accepted an empty host label, which the database refuses (a raw 23514 instead of the settings service's plain validation answer). It refuses it itself now, so the
    // value that the database would refuse never reaches it.
    it("a link with an empty host label is refused by normalizeBookingLink itself, so the settings service answers with its plain validation error and the database is never asked", async () => {
      for (const input of ["https://cal..com/x", "https://.cal.com/x", "https://a..b.example/x"]) expect(normalizeBookingLink(input), input).toBeNull();
    }, T);

    it("the daily counters take the thirteen metrics of the contract and no other", async () => {
      const metrics = ["discovery_runs", "companies_started", "drafts_written", "released", "held", "queued", "follow_ups_requested", "searches_queued", "contacts_found", "replies_read", "answers_written", "handed_over", "meetings_booked"];
      for (const metric of metrics) allowed(await s.insert("autopilot_counters", { org_id: orgS, day: "2026-12-01", metric, count: 1 }), `metric ${metric}`);
      for (const metric of ["bogus", "replies", "Replies_read", "", "searches_queued "]) refused(await s.insert("autopilot_counters", { org_id: orgS, day: "2026-12-02", metric, count: 1 }), `metric ${JSON.stringify(metric)}`, /autopilot_counters_metric_chk/);
      refused(await s.insert("autopilot_counters", { org_id: orgS, day: "2026-12-02", metric: "replies_read", count: -1 }), "a negative count", /autopilot_counters_count_chk/);
      expect((await h.readAdmin("autopilot_counters", `select=metric&org_id=eq.${orgS}`)).length, "exactly the thirteen accepted rows").toBe(metrics.length);
    }, T);

    it("a decision may be of the kind REPLY (an answer: no score, so no band and no overall), and every hold reason of the contract is accepted and no other", async () => {
      const c = await s.company(orgS);
      const answerDraft = await s.draft(orgS, c, { version: 7 });
      const decision = (draftId: string, over: Record<string, unknown> = {}): Promise<HttpResult> =>
        s.insert("autopilot_decisions", { org_id: orgS, draft_id: draftId, decision: "HELD", reasons: ["NO_BOOKING_LINK"], band: null, overall: null, draft_kind: "REPLY", decided_at: NOW(), first_held_at: NOW(), ...over });
      expect(AUTOPILOT_HOLD_REASONS, "the two new reasons are in the contract").toEqual(expect.arrayContaining(["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"]));
      allowed(await decision(answerDraft, { reasons: [...AUTOPILOT_HOLD_REASONS] }), "a held answer with every reason of the contract");
      const second = await s.draft(orgS, c, { version: 8 });
      refused(await decision(second, { reasons: ["NO_BOOKING_LINK", "MADE_UP_REASON"] }), "a reason that is not in the list", /autopilot_decisions_reasons_chk/);
      refused(await decision(second, { draft_kind: "ANSWER" }), "a kind that is not in the list", /autopilot_decisions_kind_chk/);
      allowed(await decision(second, { decision: "RELEASED", reasons: [], first_held_at: null }), "a released answer");
    }, T);
  });

  // =================================================================================================================
  // E. the replies guard
  // =================================================================================================================
  describe("E. the replies guard", () => {
    const world = async (): Promise<{ c: string; k: { id: string } }> => {
      const c = await s.company(orgG);
      return { c, k: await s.contact(orgG, c) };
    };

    it("a new reply is NEW with its text and nothing decided; it belongs to a company and a contact of its own organization (and company) and to a message of its own organization and company", async () => {
      const { c, k } = await world();
      const ok = await s.reply(orgG, c, k.id);
      expect([ok.state, ok.class, ok.class_source, ok.hand_over, ok.answer_draft_id, ok.classify_attempts, ok.outreach_id], "a stored reply").toEqual(["NEW", null, null, [], null, 0, null]);
      expect(ok.text_hash).toMatch(/^[0-9a-f]{64}$/);
      const otherCompany = await s.company(orgG);
      const otherOrgCompany = await s.company(orgB);
      const kB = await s.contact(orgB, otherOrgCompany);
      refused(await s.insert("replies", s.replyRow(orgG, otherOrgCompany, k.id)), "a company of another organization", /a reply must belong to a company of its own organization/);
      refused(await s.insert("replies", s.replyRow(orgG, s.uuid(), k.id)), "a company that does not exist", /a reply must belong to a company of its own organization/);
      refused(await s.insert("replies", s.replyRow(orgG, otherCompany, k.id)), "a contact of another company", /a reply must belong to a contact of its own organization and company/);
      refused(await s.insert("replies", s.replyRow(orgG, c, kB.id)), "a contact of another organization", /a reply must belong to a contact of its own organization and company/);
      refused(await s.insert("replies", s.replyRow(orgG, c, s.uuid())), "a contact that does not exist", /a reply must belong to a contact of its own organization and company/);
      // the message it follows
      const mine = await s.sent(orgG, reviewerG.user.id, { companyId: c });
      const sentB = await s.sent(orgB, adminB.user.id);
      const sentOtherCompany = await s.sent(orgG, reviewerG.user.id);
      const followed = await s.reply(orgG, c, k.id, { outreachId: mine.outreachId });
      expect(followed.outreach_id, "a reply that follows a message of its own company").toBe(mine.outreachId);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { outreachId: sentB.outreachId })), "a message of another organization", /a reply must follow a message of its own organization and company/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { outreachId: sentOtherCompany.outreachId })), "a message of another company", /a reply must follow a message of its own organization and company/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { outreachId: s.uuid() })), "a message that does not exist", /a reply must follow a message of its own organization and company/);
    }, T);

    it("a reply starts as NEW with no class, no reason, no answer and no failed attempt, and with its text; the checks of the table refuse a bad hash, a long text and a retention time before the reply", async () => {
      const { c, k } = await world();
      const draftId = await s.draft(orgG, c, { version: 21 });
      const started = [
        { state: "CLASSIFIED", class: "OTHER", class_source: "rule" }, { state: "CLOSED", class: "OTHER", class_source: "rule" }, { state: "HANDED_OVER", class: "OTHER", class_source: "rule" }, { state: "ANSWERED", class: "INTERESTED", class_source: "ai" },
        { class: "OTHER", class_source: "rule" }, { hand_over: ["UNCLEAR"] }, { classify_attempts: 1 }, { answer_draft_id: draftId },
      ];
      for (const extra of started) refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { extra })), `a new reply with ${JSON.stringify(extra)}`, /a reply starts as NEW with no class, no reason, no answer and no failed attempt/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { text: null, textHash: sha256Hex("no text") })), "a new reply with no text", /a new reply has its text/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { textHash: "not-a-hash" })), "a hash that is not 64 hex characters", /replies_text_hash_chk/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { textHash: sha256Hex("x").toUpperCase() })), "an upper-case hash", /replies_text_hash_chk/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { text: "x".repeat(2001), textHash: sha256Hex("long") })), "a text of 2001 characters", /replies_text_chk/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { text: "", textHash: sha256Hex("empty") })), "an empty text", /replies_text_chk/);
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { receivedAt: isoOffset(-HOUR), expiresAt: isoOffset(-2 * HOUR), textHash: sha256Hex("time") })), "a retention time before the reply", /replies_expires_chk/);
      allowed(await s.insert("replies", s.replyRow(orgG, c, k.id, { text: "x".repeat(2000), textHash: sha256Hex("exactly 2000") })), "a text of exactly 2000 characters");
      expect((await s.dbReplies(orgG)).filter((r) => r.contact_id === k.id).length, "only the one accepted reply was stored for this contact").toBe(1);
    }, T);

    it("the same text of the same contact is stored once; the same text of another contact is a new row", async () => {
      const { c, k } = await world();
      const k2 = await s.contact(orgG, c);
      const text = `Same words ${mark}`;
      await s.reply(orgG, c, k.id, { text });
      refused(await s.insert("replies", s.replyRow(orgG, c, k.id, { text })), "the same text of the same contact", /replies_contact_text_key|duplicate key/, "23505");
      allowed(await s.insert("replies", s.replyRow(orgG, c, k2.id, { text })), "the same text of another contact");
    }, T);

    it("identity never changes: id, organization, company, contact, hash, received time and created time; the message it follows never changes", async () => {
      const { c, k } = await world();
      const r = await s.reply(orgG, c, k.id);
      const other = await s.company(orgG);
      const k2 = await s.contact(orgG, other);
      const changes: [string, Record<string, unknown>][] = [
        ["company_id", { company_id: other }], ["contact_id", { contact_id: k2.id }], ["org_id", { org_id: orgB }], ["text_hash", { text_hash: sha256Hex("another text") }], ["received_at", { received_at: isoOffset(-5 * HOUR) }],
        ["created_at", { created_at: isoOffset(-5 * HOUR) }], ["id", { id: s.uuid() }],
      ];
      for (const [field, body] of changes) refused(await patchOf("replies", orgG, r.id, body), `${field} changes`, new RegExp(`reply field ${field} cannot be changed`));
      const mine = await s.sent(orgG, reviewerG.user.id, { companyId: c });
      refused(await patchOf("replies", orgG, r.id, { outreach_id: mine.outreachId }), "a message is attached later", /reply field outreach_id cannot be changed/);
      expect(await s.dbReply(orgG, r.id), "the row is exactly as it was").toMatchObject({ company_id: c, contact_id: k.id, org_id: orgG, text_hash: r.text_hash, received_at: r.received_at, outreach_id: null });
    }, T);

    it("the text is never edited and only the retention job removes it; the retention time can be extended and never moved back; the failed attempts never go down", async () => {
      const { c, k } = await world();
      const r = await s.reply(orgG, c, k.id);
      refused(await patchOf("replies", orgG, r.id, { text: `An edited text ${mark}` }), "the text is edited", /a reply text is never edited; only the retention job removes it/);
      refused(await patchOf("replies", orgG, r.id, { expires_at: isoOffset(29 * DAY_MS) }), "the retention time moves back", /the retention time of a reply never moves back/);
      allowed(await patchOf("replies", orgG, r.id, { expires_at: isoOffset(40 * DAY_MS) }), "the retention time is extended");
      allowed(await patchOf("replies", orgG, r.id, { classify_attempts: 2 }), "a failed attempt is counted");
      refused(await patchOf("replies", orgG, r.id, { classify_attempts: 1 }), "the attempts go down", /the failed attempts of a reply never go down/);
      refused(await patchOf("replies", orgG, r.id, { classify_attempts: 11 }), "more than ten attempts", /replies_attempts_chk/);
      allowed(await patchOf("replies", orgG, r.id, { text: null }), "the retention job removes the text");
      refused(await patchOf("replies", orgG, r.id, { text: `Put back ${mark}` }), "a removed text is written back", /a reply text is never edited; only the retention job removes it/);
      expect(await s.dbReply(orgG, r.id), "the state and the hash stay").toMatchObject({ text: null, text_hash: r.text_hash, state: "NEW", classify_attempts: 2 });
    }, T);

    it("the retention step as the code makes it (text and hash set to null together) matches the database that is there: accepted with 20261217060000, refused without it", async () => {
      const { c, k } = await world();
      const r = await s.reply(orgG, c, k.id);
      const both = await patchOf("replies", orgG, r.id, { text: null, text_hash: null });
      if (both.status < 300) {
        // 20261217060000 is applied: the hash goes with the text, and only then
        expect(await s.dbReply(orgG, r.id), "text and hash are both gone").toMatchObject({ text: null, text_hash: null });
        const live2 = await s.reply(orgG, c, k.id, { text: `Another live reply ${mark}` });
        refused(await patchOf("replies", orgG, live2.id, { text_hash: null }), "the hash goes while the text stays", /reply field text_hash cannot be changed|replies_hash_needs_text_chk/);
        refused(await patchOf("replies", orgG, live2.id, { text: null, text_hash: sha256Hex("something") }), "the hash is replaced while the text goes", /reply field text_hash cannot be changed/);
      } else {
        console.warn("[rls-cr018-f24-live] 20261217060000 (the retention job clears the hash with the text) is NOT applied here: purgeExpiredReplies in lib/server/reply-store.ts is refused by this database until it is.");
        refused(both, "text and hash set to null together, without 20261217060000", /reply field text_hash cannot be changed|text_hash/);
        expect(await s.dbReply(orgG, r.id), "nothing was changed by the refused step").toMatchObject({ text: r.text, text_hash: r.text_hash });
        allowed(await patchOf("replies", orgG, r.id, { text: null }), "the text alone can be removed");
      }
      // in both cases a hash is never replaced by another value
      const third = await s.reply(orgG, c, k.id, { text: `Third reply ${mark}` });
      refused(await patchOf("replies", orgG, third.id, { text_hash: sha256Hex("not mine") }), "the hash is replaced", /reply field text_hash cannot be changed/);
    }, T);

    it("every state move: the database allows exactly the moves of the contract (REPLY_TRANSITIONS) and refuses every other, in every pair", async () => {
      const { c, k } = await world();
      let n = 0;
      const inState = async (state: ReplyState): Promise<string> => {
        n += 1;
        const row = state === "NEW" ? await s.reply(orgG, c, k.id, { text: `Matrix ${state} ${n} ${mark}` }) : await s.classified(orgG, c, k.id, { text: `Matrix ${state} ${n} ${mark}` });
        if (state === "ANSWERED" || state === "HANDED_OVER" || state === "CLOSED") allowed(await patchOf("replies", orgG, row.id, { state }), `set-up: ${state}`);
        return row.id;
      };
      for (const from of REPLY_STATES) {
        for (const to of REPLY_STATES) {
          if (from === to) continue;
          const id = await inState(from);
          const body = from === "NEW" ? { ...s.classifyBody(), state: to } : { state: to };
          const r = await patchOf("replies", orgG, id, body);
          const legal = REPLY_TRANSITIONS[from].includes(to);
          if (legal) allowed(r, `${from} to ${to} is in the contract`);
          else refused(r, `${from} to ${to} is not in the contract`, /that reply state move is not allowed/);
        }
      }
    }, T);

    it("a class is set once, on the move out of NEW, with its source, and never changes; a class needs a source and a state that has left NEW", async () => {
      const { c, k } = await world();
      const r = await s.classified(orgG, c, k.id, { cls: "INTERESTED", source: "ai" });
      refused(await patchOf("replies", orgG, r.id, { class: "QUESTION" }), "the class changes", /a reply class never changes once it is set/);
      refused(await patchOf("replies", orgG, r.id, { class_source: "rule" }), "the source of the class changes", /a reply class never changes once it is set/);
      refused(await patchOf("replies", orgG, r.id, { class: null, class_source: null }), "the class is cleared", /a reply class never changes once it is set/);
      const fresh = await s.reply(orgG, c, k.id);
      refused(await patchOf("replies", orgG, fresh.id, { state: "CLASSIFIED" }), "a move out of NEW with no class", /replies_class_pair_chk/);
      refused(await patchOf("replies", orgG, fresh.id, { class: "OTHER", class_source: "rule" }), "a class while the state is still NEW", /replies_class_pair_chk/);
      refused(await patchOf("replies", orgG, fresh.id, { state: "CLASSIFIED", class: "OTHER" }), "a class with no source", /replies_class_pair_chk/);
      refused(await patchOf("replies", orgG, fresh.id, { state: "CLASSIFIED", class: "LOVE_IT", class_source: "ai" }), "a class that is not in the list", /replies_class_chk/);
      refused(await patchOf("replies", orgG, fresh.id, { state: "CLASSIFIED", class: "OTHER", class_source: "guess" }), "a source that is not in the list", /replies_class_source_chk/);
      for (const cls of REPLY_CLASSES) {
        const one = await s.reply(orgG, c, k.id);
        allowed(await patchOf("replies", orgG, one.id, s.classifyBody({ cls, source: "rule" })), `the class ${cls}`);
      }
    }, T);

    it("the hand-over reasons can change while a reply is NEW or CLASSIFIED (and with the move out of CLASSIFIED), and are fixed once it is answered, handed over or closed; only reasons of the contract are accepted", async () => {
      const { c, k } = await world();
      const fresh = await s.reply(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, fresh.id, { hand_over: ["UNCLEAR"] }), "a reason while NEW");
      const r = await s.classified(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, r.id, { hand_over: ["PRICE_OR_CONTRACT"] }), "a reason while CLASSIFIED");
      allowed(await patchOf("replies", orgG, r.id, { state: "HANDED_OVER", hand_over: ["PRICE_OR_CONTRACT", "ARE_YOU_A_BOT"] }), "the hand-over with its reasons");
      refused(await patchOf("replies", orgG, r.id, { hand_over: [] }), "a reason removed after the hand-over", /the hand-over reasons are fixed once a reply is answered, handed over or closed/);
      refused(await patchOf("replies", orgG, r.id, { state: "CLOSED", hand_over: ["UNCLEAR"] }), "the reasons change with the close", /the hand-over reasons are fixed once a reply is answered, handed over or closed/);
      allowed(await patchOf("replies", orgG, r.id, { state: "CLOSED" }), "the close with the reasons as they were");
      const answered = await s.classified(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, answered.id, { state: "ANSWERED" }), "answered");
      refused(await patchOf("replies", orgG, answered.id, { hand_over: ["UNCLEAR"] }), "a reason added after the answer", /the hand-over reasons are fixed once a reply is answered, handed over or closed/);
      const bad = await s.classified(orgG, c, k.id);
      refused(await patchOf("replies", orgG, bad.id, { hand_over: ["MADE_UP"] }), "a reason that is not in the list", /replies_hand_over_chk/);
      expect(HAND_OVER_REASONS.length, "the table takes at most twelve reasons, and the contract lists no more").toBeLessThanOrEqual(12);
      allowed(await patchOf("replies", orgG, bad.id, { hand_over: [...HAND_OVER_REASONS] }), "every reason of the contract");
    }, T);

    it("the answer draft is set once, only on the move from CLASSIFIED to ANSWERED, and names a draft of the reply's own organization and company; it is never replaced", async () => {
      const { c, k } = await world();
      const mine = await s.classified(orgG, c, k.id);
      const draftOfOtherCompany = await s.draft(orgG, await s.company(orgG), { version: 31 });
      const draftOfOtherOrg = await s.draft(orgB, await s.company(orgB), { version: 32 });
      const answer = await s.mustInsert("drafts", s.draftRow(orgG, c, { version: 33, ...s.answerBody(mine.id) }), "answer draft");
      refused(await patchOf("replies", orgG, mine.id, { state: "HANDED_OVER", answer_draft_id: answer }), "an answer set on a hand-over", /an answer draft is set only when a classified reply becomes ANSWERED/);
      refused(await patchOf("replies", orgG, mine.id, { answer_draft_id: answer }), "an answer set with no move", /an answer draft is set only when a classified reply becomes ANSWERED/);
      refused(await patchOf("replies", orgG, mine.id, { state: "ANSWERED", answer_draft_id: draftOfOtherCompany }), "the draft of another company", /an answer draft must belong to its own organization and company/);
      refused(await patchOf("replies", orgG, mine.id, { state: "ANSWERED", answer_draft_id: draftOfOtherOrg }), "the draft of another organization", /an answer draft must belong to its own organization and company/);
      allowed(await patchOf("replies", orgG, mine.id, { state: "ANSWERED", answer_draft_id: answer }), "the move to ANSWERED with its draft");
      refused(await patchOf("replies", orgG, mine.id, { answer_draft_id: draftOfOtherCompany }), "the draft is replaced", /an answer draft is never replaced/);
      expect((await s.dbReply(orgG, mine.id)).answer_draft_id, "the first draft stays").toBe(answer);
      // a reply that was answered with no draft (answered by hand) cannot get one later
      const bare = await s.classified(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, bare.id, { state: "ANSWERED" }), "answered with no draft");
      refused(await patchOf("replies", orgG, bare.id, { answer_draft_id: draftOfOtherCompany }), "a draft added after the answer", /an answer draft is set only when a classified reply becomes ANSWERED/);
      refused(await s.insert("replies", s.replyRow(orgG, c, (await s.contact(orgG, c)).id, { extra: { answer_draft_id: answer } })), "a new reply that names a draft", /a reply starts as NEW/);
    }, T);
  });

  // =================================================================================================================
  // F. the answer drafts guard (sequence 3)
  // =================================================================================================================
  describe("F. answer drafts (sequence 3): what an answer may name, and when the Autopilot may approve one", () => {
    const baseSettings = { enabled: true, paused: false, pause_reason: null, paused_at: null, read_replies: true, answer_replies: true, booking_link: LINK };
    const setSettings = async (over: Record<string, unknown> = {}): Promise<void> => {
      const body = { ...baseSettings, ...over };
      const exists = (await h.readAdmin("autopilot_settings", `select=org_id&org_id=eq.${orgG}`)).length > 0;
      if (!exists) await autopilotRow(orgG, body);
      else allowed(await settingsPatch(orgG, body), "set-up: the settings row of org G");
    };
    const answerAs = (replyId: string, companyId: string, version: number, over: Record<string, unknown> = {}): Promise<HttpResult> => s.insert("drafts", s.draftRow(orgG, companyId, { version, ...s.answerBody(replyId), ...over }));
    const byAutopilot = (id: string, over: Record<string, unknown> = {}): Promise<HttpResult> => patchOf("drafts", orgG, id, { state: "APPROVED", approved_via: "autopilot", approved_at: NOW(), ...over });
    const byPerson = (id: string): Promise<HttpResult> => patchOf("drafts", orgG, id, { state: "APPROVED", approved_by: reviewerG.user.id, approved_at: NOW() });
    /** A company, a contact, a classified INTERESTED reply with no reason and an answer draft for it, DRAFT_READY. */
    const answered = async (o: { country?: string; cls?: string; handOver?: readonly string[]; version?: number } = {}): Promise<{ c: string; k: { id: string }; r: { id: string }; d: string }> => {
      const c = await s.company(orgG, { country: o.country });
      const k = await s.contact(orgG, c);
      const r = await s.classified(orgG, c, k.id, { cls: o.cls ?? "INTERESTED", handOver: o.handOver ?? [] });
      const d = await s.mustInsert("drafts", s.draftRow(orgG, c, { version: o.version ?? 1, ...s.answerBody(r.id) }), "answer draft");
      return { c, k, r, d };
    };

    it("an answer names the reply it answers, has no parent and no requester, and is one row per reply: the database accepts the right one and refuses each wrong one", async () => {
      await setSettings();
      const w = await answered();
      expect(await h.readAdmin("drafts", `select=sequence,reply_to_id,parent_draft_id,requested_by&org_id=eq.${orgG}&id=eq.${w.d}`), "the stored answer").toEqual([{ sequence: 3, reply_to_id: w.r.id, parent_draft_id: null, requested_by: null }]);
      const c = w.c;
      const k2 = await s.contact(orgG, c);
      const r2 = await s.classified(orgG, c, k2.id);
      const parent = await s.draft(orgG, c, { version: 2 });
      refused(await s.insert("drafts", s.draftRow(orgG, c, { version: 3, sequence: 3 })), "an answer with no reply", /an answer draft needs the reply it answers/);
      refused(await answerAs(r2.id, c, 4, { parent_draft_id: parent }), "an answer with a parent", /an answer draft has no parent/);
      refused(await answerAs(r2.id, c, 5, { requested_by: reviewerG.user.id }), "an answer a person asked for", /an answer draft is written by the system: no person asked for it/);
      refused(await answerAs(s.uuid(), c, 6), "an answer to a reply that does not exist", /the reply of an answer draft does not exist/);
      const oc = await s.company(orgB);
      const ok2 = await s.contact(orgB, oc);
      const rB = await s.classified(orgB, oc, ok2.id);
      refused(await answerAs(rB.id, c, 7), "an answer to the reply of another organization", /the reply of an answer draft must belong to the same organization/);
      const otherCompany = await s.company(orgG);
      refused(await answerAs(r2.id, otherCompany, 8), "an answer to the reply of another company", /the reply of an answer draft must belong to the same company/);
      refused(await answerAs(w.r.id, c, 9), "a second answer to the same reply", /drafts_reply_to_key|duplicate key/, "23505");
      refused(await s.insert("drafts", s.draftRow(orgG, c, { version: 10, sequence: 4 })), "a draft of the sequence 4", /there is no draft sequence 4|drafts_sequence_chk/);
      refused(await s.insert("drafts", s.draftRow(orgG, c, { version: 11, reply_to_id: r2.id })), "a first message that names a reply", /only an answer to a reply \(sequence 3\) names a reply/);
    }, T);

    it("only an INTERESTED or QUESTION reply with no hand-over reason, in the state CLASSIFIED or ANSWERED, is answered", async () => {
      await setSettings();
      let version = 40;
      for (const cls of REPLY_CLASSES) {
        const c = await s.company(orgG);
        const k = await s.contact(orgG, c);
        const r = await s.classified(orgG, c, k.id, { cls, source: "rule" });
        version += 1;
        const res = await answerAs(r.id, c, version);
        if (cls === "INTERESTED" || cls === "QUESTION") allowed(res, `an answer to a ${cls} reply`);
        else refused(res, `an answer to a ${cls} reply`, /only an INTERESTED or QUESTION reply is answered/);
      }
      const c = await s.company(orgG);
      const k = await s.contact(orgG, c);
      const fresh = await s.reply(orgG, c, k.id);
      refused(await answerAs(fresh.id, c, 60), "an answer to a reply that is not classified", /only an INTERESTED or QUESTION reply is answered/);
      const reasoned = await s.classified(orgG, c, k.id, { handOver: ["PRICE_OR_CONTRACT"] });
      refused(await answerAs(reasoned.id, c, 61), "an answer to a reply with a hand-over reason", /a reply with a hand-over reason is answered by a person/);
      const handed = await s.classified(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, handed.id, { state: "HANDED_OVER" }), "set-up: handed over");
      refused(await answerAs(handed.id, c, 62), "an answer to a reply that was handed over", /only a classified or answered reply is answered/);
      const closed = await s.classified(orgG, c, k.id);
      allowed(await patchOf("replies", orgG, closed.id, { state: "CLOSED" }), "set-up: closed");
      refused(await answerAs(closed.id, c, 63), "an answer to a reply that was closed", /only a classified or answered reply is answered/);
    }, T);

    it("the reply of an answer never changes, and only an answer names a reply", async () => {
      await setSettings();
      const w = await answered({ version: 70 });
      const k2 = await s.contact(orgG, w.c);
      const r2 = await s.classified(orgG, w.c, k2.id);
      refused(await patchOf("drafts", orgG, w.d, { reply_to_id: r2.id }), "the reply of an answer changes", /draft field reply_to_id cannot be changed/);
      refused(await patchOf("drafts", orgG, w.d, { sequence: 1 }), "an answer becomes a first message", /draft field sequence cannot be changed/);
      const first = await s.draft(orgG, w.c, { version: 71 });
      refused(await patchOf("drafts", orgG, first, { reply_to_id: r2.id }), "a first message is given a reply", /only an answer to a reply \(sequence 3\) names a reply/);
    }, T);

    it("the Autopilot approves a good answer: no approver, a time, the way F1 approves a first message", async () => {
      await setSettings();
      const w = await answered({ version: 80 });
      allowed(await byAutopilot(w.d), "the approval by the Autopilot");
      expect(await h.readAdmin("drafts", `select=state,approved_via,approved_by,sequence&org_id=eq.${orgG}&id=eq.${w.d}`)).toEqual([{ state: "APPROVED", approved_via: "autopilot", approved_by: null, sequence: 3 }]);
    }, T);

    it("the Autopilot approves an answer only while answering is switched on and a booking link is saved, and only while Autopilot is on and not paused", async () => {
      const w = await answered({ version: 90 });
      const why = /the autopilot approves an answer only while answering is switched on and a booking link is saved/;
      await setSettings({ answer_replies: false });
      refused(await byAutopilot(w.d), "answering is off", why);
      await setSettings({ booking_link: null });
      refused(await byAutopilot(w.d), "no booking link is saved", why);
      await setSettings({ enabled: false });
      refused(await byAutopilot(w.d), "Autopilot is off", /the autopilot is not switched on for this organization, or it is paused/);
      await setSettings({ paused: true, pause_reason: "MANUAL", paused_at: NOW() });
      refused(await byAutopilot(w.d), "Autopilot is paused", /the autopilot is not switched on for this organization, or it is paused/);
      await setSettings();
      allowed(await byAutopilot(w.d), "with everything on, the same draft is approved");
    }, T);

    it("a person may approve an answer in every one of those cases (the limits bind the system, not the person), except for a contact who asked to be left alone", async () => {
      await setSettings({ answer_replies: false, booking_link: null, enabled: false });
      const w = await answered({ version: 100 });
      allowed(await byPerson(w.d), "a person approves with answering off, no link and Autopilot off");
      const x = await answered({ version: 101 });
      allowed(await patchOf("outreach_contacts", orgG, x.k.id, { do_not_contact: true }), "set-up: a stop");
      refused(await byPerson(x.d), "a person approves an answer for a contact with a stop", /an answer for a contact who asked to be left alone cannot be approved/);
      await setSettings();
      refused(await byAutopilot(x.d), "the Autopilot approves an answer for a contact with a stop", /an answer for a contact who asked to be left alone cannot be approved/);
    }, T);

    it("the Autopilot never approves an answer to a reply that got a hand-over reason after the answer was written, nor in a closed conversation; a person still can", async () => {
      await setSettings();
      const a = await answered({ version: 110 });
      allowed(await patchOf("replies", orgG, a.r.id, { hand_over: ["UNCLEAR"] }), "set-up: a reason is added while CLASSIFIED");
      refused(await byAutopilot(a.d), "a reply with a hand-over reason", /the autopilot approves an answer only for an INTERESTED or QUESTION reply with no hand-over reason/);
      allowed(await byPerson(a.d), "a person approves it");
      const b = await answered({ version: 111 });
      allowed(await patchOf("outreach_contacts", orgG, b.k.id, { thread_closed_at: isoOffset(-HOUR) }), "set-up: the conversation is closed");
      refused(await byAutopilot(b.d), "a closed conversation", /the autopilot does not approve an answer in a conversation that is closed/);
      allowed(await byPerson(b.d), "a person approves it");
    }, T);

    it("the Autopilot never approves an answer for a company in Germany or one that is suppressed; a person may approve the second, and the first needs the recorded consent", async () => {
      await setSettings();
      const de = await answered({ country: "DE", version: 120 });
      refused(await byAutopilot(de.d), "a company in Germany", /the autopilot does not approve a draft for a company in Germany/);
      refused(await byPerson(de.d), "a person approves for Germany with no consent confirmation", /a draft for a company in Germany needs the recorded consent confirmation before it is approved/);
      const blocked = await answered({ version: 121 });
      allowed(await h.service("PATCH", `/companies?org_id=eq.${orgG}&id=eq.${blocked.c}`, { status: "SUPPRESSED" }), "set-up: the company is suppressed");
      refused(await byAutopilot(blocked.d), "a suppressed company", /the autopilot does not approve a draft for a company that is on hold or blocked/);
    }, T);

    it("the Autopilot approves at most four answers in one conversation: the fifth is refused, a person may still approve it, another conversation is not counted", async () => {
      await setSettings();
      const c = await s.company(orgG);
      const k = await s.contact(orgG, c);
      const drafts: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const r = await s.classified(orgG, c, k.id, { text: `Turn ${i} of the conversation ${mark}` });
        drafts.push(await s.mustInsert("drafts", s.draftRow(orgG, c, { version: 130 + i, ...s.answerBody(r.id) }), `answer ${i}`));
      }
      for (const [i, d] of drafts.slice(0, 4).entries()) allowed(await byAutopilot(d), `automatic answer ${i + 1} of 4`);
      refused(await byAutopilot(drafts[4]!), "the fifth automatic answer", /the autopilot approves at most 4 answers in one conversation/);
      const other = await answered({ version: 140 });
      allowed(await byAutopilot(other.d), "an answer in another conversation is counted for itself");
      allowed(await byPerson(drafts[4]!), "a person approves the fifth answer");
    }, T);

    it("an answer whose reply is gone cannot be approved: when the contact is deleted the reply goes with it and the answer's reply_to_id becomes null", async () => {
      await setSettings();
      const w = await answered({ version: 150 });
      const gone = await h.service("DELETE", `/outreach_contacts?org_id=eq.${orgG}&id=eq.${w.k.id}`);
      expect([200, 204], `the contact is deleted (HTTP ${gone.status}: ${gone.text.slice(0, 160)})`).toContain(gone.status);
      expect(await h.readAdmin("drafts", `select=reply_to_id,sequence&org_id=eq.${orgG}&id=eq.${w.d}`), "the answer stays, with no reply").toEqual([{ reply_to_id: null, sequence: 3 }]);
      refused(await byPerson(w.d), "a person approves an answer whose reply is gone", /an answer whose reply is gone cannot be approved/);
      refused(await byAutopilot(w.d), "the Autopilot approves an answer whose reply is gone", /an answer whose reply is gone cannot be approved/);
    }, T);
  });

  // =================================================================================================================
  // G. the outreach outcome guard
  // =================================================================================================================
  describe("G. outreach outcomes: who set them", () => {
    /** A sent message with no outcome, on a company of its own (so each case has a message of its own: one message per draft). */
    const fresh = async (over: Record<string, unknown> = {}): Promise<string> => {
      const c = await s.company(orgG);
      const d = await s.exportedDraft(orgG, c, reviewerG.user.id);
      return s.sentMessage(orgG, c, d, reviewerG.user.id, over);
    };
    const outcome = (id: string, body: Record<string, unknown>): Promise<HttpResult> => patchOf("outreach_messages", orgG, id, body);
    const bySystem = (id: string, outcomeName: string, over: Record<string, unknown> = {}): Promise<HttpResult> => outcome(id, { outcome: outcomeName, outcome_at: NOW(), outcome_by: null, outcome_source: "autopilot", ...over });
    const byPerson = (id: string, outcomeName: string, over: Record<string, unknown> = {}): Promise<HttpResult> => outcome(id, { outcome: outcomeName, outcome_at: NOW(), outcome_by: reviewerG.user.id, outcome_source: "person", ...over });

    it("the system sets REPLIED or MEETING with no person and its source recorded; it can move a REPLIED to MEETING", async () => {
      const id = await fresh();
      const r = await bySystem(id, "REPLIED");
      allowed(r, "the system sets REPLIED");
      expect(rowsOf(r)[0]).toMatchObject({ outcome: "REPLIED", outcome_by: null, outcome_source: "autopilot" });
      allowed(await bySystem(id, "MEETING"), "the system moves REPLIED to MEETING");
      expect((await h.readAdmin<Record<string, unknown>>("outreach_messages", `select=outcome,outcome_by,outcome_source&org_id=eq.${orgG}&id=eq.${id}`))[0]).toEqual({ outcome: "MEETING", outcome_by: null, outcome_source: "autopilot" });
      const direct = await fresh();
      allowed(await bySystem(direct, "MEETING"), "the system sets MEETING from no outcome");
    }, T);

    it("the system never names a person, never sets NO_REPLY or BOUNCED, and never lowers a meeting (whoever set it)", async () => {
      const a = await fresh();
      refused(await bySystem(a, "REPLIED", { outcome_by: reviewerG.user.id }), "the system names a person", /an outcome set by the system has no person/);
      for (const bad of ["NO_REPLY", "BOUNCED"]) refused(await bySystem(a, bad), `the system sets ${bad}`, /the system sets only REPLIED or MEETING/);
      const b = await fresh();
      allowed(await bySystem(b, "MEETING"), "set-up: a meeting by the system");
      refused(await bySystem(b, "REPLIED"), "the system lowers its own meeting", /the system never lowers a meeting/);
      const c = await fresh();
      allowed(await byPerson(c, "MEETING"), "set-up: a meeting by a person");
      refused(await bySystem(c, "REPLIED"), "the system lowers a person's meeting", /the system never lowers a meeting/);
      expect((await h.readAdmin<{ outcome: string; outcome_source: string }>("outreach_messages", `select=outcome,outcome_source&org_id=eq.${orgG}&id=eq.${c}`))[0], "the person's meeting is untouched").toEqual({ outcome: "MEETING", outcome_source: "person" });
    }, T);

    it("a person's outcome needs its person (also with no source, as rows made before the source existed); the source is person or autopilot and exists only with an outcome; an outcome has its time", async () => {
      const id = await fresh();
      refused(await outcome(id, { outcome: "REPLIED", outcome_at: NOW(), outcome_by: null, outcome_source: "person" }), "a person's outcome with no person", /an outcome set by a person needs outcome_by/);
      refused(await outcome(id, { outcome: "REPLIED", outcome_at: NOW(), outcome_by: null, outcome_source: null }), "an outcome with no source and no person", /an outcome set by a person needs outcome_by/);
      refused(await bySystem(id, "REPLIED", { outcome_source: "robot" }), "a source that is not in the list", /an outcome source is person or autopilot/);
      refused(await outcome(id, { outcome_source: "autopilot" }), "a source with no outcome", /outcome_at, outcome_by and outcome_source are cleared together with the outcome/);
      refused(await outcome(id, { outcome: "REPLIED", outcome_at: null, outcome_by: reviewerG.user.id, outcome_source: "person" }), "an outcome with no time", /an outcome is set together with outcome_at|outreach_messages_outcome_pair_chk/);
      allowed(await outcome(id, { outcome: "REPLIED", outcome_at: NOW(), outcome_by: reviewerG.user.id, outcome_source: null }), "an outcome with a person and no source (an older row)");
      allowed(await byPerson(id, "NO_REPLY"), "a person sets NO_REPLY");
      allowed(await byPerson(id, "BOUNCED"), "a person sets BOUNCED");
      allowed(await outcome(id, { outcome: null, outcome_at: null, outcome_by: null, outcome_source: null }), "a person clears the outcome");
    }, T);

    it("a reply, a meeting or a bounce clears the follow-up date: the system's outcome must clear it in the same update", async () => {
      const sentOn = new Date().toISOString().slice(0, 10);
      const withFollowUp = await fresh({ follow_up_on: new Date(Date.now() + 3 * DAY_MS).toISOString().slice(0, 10), sent_on: sentOn });
      refused(await bySystem(withFollowUp, "REPLIED"), "an outcome that leaves a follow-up date", /a reply, a meeting or a bounce clears the follow-up date/);
      const r = await bySystem(withFollowUp, "REPLIED", { follow_up_on: null });
      allowed(r, "the same outcome with the date cleared");
      expect(rowsOf(r)[0]).toMatchObject({ outcome: "REPLIED", follow_up_on: null, outcome_source: "autopilot" });
    }, T);
  });

  // =================================================================================================================
  // H. the bell guard
  // =================================================================================================================
  describe("H. the bell: notification keys and owners", () => {
    const read = (userId: string, key: string, org = orgG): Promise<HttpResult> => s.insert("notification_reads", { org_id: org, user_id: userId, event_key: key, event_at: NOW() });
    const KEY_RULE = /a notification key is kind:uuid with a known kind and a lower-case uuid/;

    it("every notification kind of the contract is accepted with a lower-case uuid (reply_needs_you and meeting_booked among them)", async () => {
      expect(NOTIFICATION_KINDS, "the contract lists the two reply kinds").toEqual(expect.arrayContaining(["reply_needs_you", "meeting_booked"]));
      for (const kind of NOTIFICATION_KINDS) allowed(await read(reviewerG.user.id, `${kind}:${s.uuid()}`), `a key of the kind ${kind}`);
    }, T);

    it("a made-up kind, an upper-case uuid, a short id, a missing id, extra characters and a prefix are refused", async () => {
      const id = s.uuid();
      const keys = [
        `reply_pending:${id}`, `meeting_booked:${id.toUpperCase()}`, `reply_needs_you:${id.slice(0, 20)}`, "reply_needs_you", "reply_needs_you:", `reply_needs_you:${id}x`, ` reply_needs_you:${id}`, `xreply_needs_you:${id}`,
        `reply_needs_you ${id}`, `reply_needs_you:${id}\n`, `meetingbooked:${id}`, `${id}`,
      ];
      for (const key of keys) refused(await read(reviewerG.user.id, key), `the key ${JSON.stringify(key)}`, new RegExp(`${KEY_RULE.source}|notification_reads_event_key_check`));
    }, T);

    it("the person must be an active member of the organization (for a read mark and for the read-all cursor), and a mark never moves to another person or organization", async () => {
      const key = `reply_needs_you:${s.uuid()}`;
      refused(await read(stranger.user.id, key), "a person with no membership", /notification read state needs an active membership of that person in that organization/);
      refused(await read(adminB.user.id, key), "a member of another organization", /notification read state needs an active membership of that person in that organization/);
      refused(await s.insert("notification_cursors", { org_id: orgG, user_id: stranger.user.id, read_all_at: NOW() }), "a cursor of a person with no membership", /notification read state needs an active membership of that person in that organization/);
      allowed(await s.insert("notification_cursors", { org_id: orgG, user_id: reviewerG.user.id, read_all_at: NOW() }), "a cursor of a member");
      allowed(await read(reviewerG.user.id, key), "a mark of a member");
      const filter = `org_id=eq.${orgG}&user_id=eq.${reviewerG.user.id}&event_key=eq.${key}`;
      refused(await h.service("PATCH", `/notification_reads?${filter}`, { user_id: adminB.user.id }, "return=representation"), "a mark moves to another person", /notification read state cannot move to another person or organization/);
      refused(await h.service("PATCH", `/notification_reads?${filter}`, { org_id: orgB }, "return=representation"), "a mark moves to another organization", /notification read state cannot move to another person or organization/);
    }, T);
  });

  // =================================================================================================================
  // I. nothing is left behind
  // =================================================================================================================
  describe("I. nothing is left behind", () => {
    it("deleting a test organization removes its replies (a cascade): the server role cannot delete them any other way", async () => {
      const orgX = await makeOrg("f24x");
      const c = await s.company(orgX);
      const k = await s.contact(orgX, c);
      await s.reply(orgX, c, k.id);
      await s.reply(orgX, c, k.id);
      const mine = async (): Promise<number> => (await h.readAdmin("replies", `select=id&org_id=eq.${orgX}`)).length;
      expect(await mine(), "the two rows are there").toBe(2);
      const del = await h.service("DELETE", `/organizations?id=eq.${orgX}`);
      expect([200, 204], `the organization is deleted (HTTP ${del.status})`).toContain(del.status);
      expect(await mine(), "the rows went with the organization").toBe(0);
      orgIds.splice(orgIds.indexOf(orgX), 1);
    }, T);
  });

  afterAll(async () => {
    const ids = [...orgIds];
    await h?.cleanup();
    // after the harness removed everything: no reply of a test organization is left
    if (!h || ids.length === 0) return;
    const rows = await h.readAdmin("replies", `select=org_id&org_id=in.(${ids.join(",")})`);
    expect(rows.length, "replies: no row of a test organization is left after the cleanup").toBe(0);
  }, T);
});
