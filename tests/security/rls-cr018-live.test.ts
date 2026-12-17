/**
 * LIVE tests for the database half of CR-018 phase F1, the Autopilot (project-docs/cr018-kickoff.md; migrations 20261216030000_be_cr018_autopilot.sql and 20261216040000_sec_cr018_draft_autopilot_guard.sql;
 * NFR-SEC-1/2/4, P1, P7). Pattern and skip rules of tests/security/rls-cr016-e2.test.ts. WS-QA. WRITTEN, NOT RUN by its author: the coordinator runs this file against the development database after
 * the two migrations are applied (it needs NO running app and no server on any port).
 *
 * NEEDS: the three Supabase variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, loaded by node from .env). No APP_BASE_URL, no M5_READY, no tick secret.
 * Without the three variables the whole file SKIPS with a printed reason. With them but WITHOUT the migrations the file FAILS in beforeAll and names the migration (a skip would hide it).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/security/rls-cr018-live.test.ts --no-file-parallelism
 *
 *   A. "the three tables stay closed": `autopilot_settings`, `autopilot_decisions` and `autopilot_counters` (RLS on, no policy, privileges only for the server role): an anonymous caller and a signed-in person of
 *      every role, of this organization and of another, read none of their rows and cannot insert, update or delete one (rows seeded with the secret key are not visible; the tables are the same after). The
 *      server role itself can read, insert and update but has NO delete grant (the rows go with their organization, which is a case of its own at the end of the file).
 *   B. "autopilot_take": the daily number is ONE atomic statement. Not executable by anon or any signed-in person. Ten calls at the same moment with limit 3 give exactly three true and a counter of 3; a limit
 *      of 0 (or less) gives false and writes NOTHING; another metric, day or organization is a separate counter; a made-up metric is refused and writes nothing.
 *   C. "the CHECK constraints": every number, band, pause pair, decision pair, reason list (the thirteen reasons of the contract and no other) and metric name (the thirteen of the contract and no other) is refused
 *      by the database when it is wrong, on insert and on update, whoever writes.
 *   D. "the drafts guard on the real table": the system's approval (`approved_via` autopilot) is refused (23514) with no settings row, with Autopilot off and with it paused; accepted with it on and not paused (no
 *      approver, a time, a draft the system asked for, a passed check, a company that is not in Germany and not suppressed, blocked, a duplicate or on hold); refused for every defect; `approved_via` never
 *      changes after the approval except when a revoked draft goes back to the queue; a person's approval is unchanged; a delivered, revoked or voided draft is not blocked because Autopilot was switched off.
 *
 * Everything this file makes is a `test_` organization and `qa-...@qa.example` users; the harness removes them (the autopilot rows go by cascade: the last case proves it).
 * ASSUMPTIONS (an unverifiable one is a TEST fault if it fails; the message says which):
 *   - PostgREST answers a check violation as HTTP 400 with `code` 23514, a unique violation as 409 with 23505 and a foreign key violation as 409 with 23503 (the pattern of every other CR file);
 *   - the refusal text of the guard is the exact sentence of the migration (a rule is named in each case; a change of wording needs a change here);
 *   - a missing privilege answers HTTP 401 or 403 (never 200); a missing policy answers 200 with an empty list or 401/403.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTOPILOT_HOLD_REASONS, AutopilotDayNumbers } from "../../lib/contracts/autopilot";
import { announceSkip, live, skipReason } from "../support/env";
import {
  dbAutopilotSettings, dbCounters, dbDecision, dbDraftFull, patchAutopilotSettings, rpcTake, seedAutopilotSettings, seedCounter, seedDecision, setAutopilotRow, take, approveAsAutopilot,
} from "../support/cr018-live";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";

const skipDb = skipReason(false);
announceSkip("rls-cr018-live (the three Autopilot tables, autopilot_take, the CHECK constraints, the drafts guard)", skipDb);

const T = 600_000;
const MIGRATIONS = "20261216030000_be_cr018_autopilot.sql and 20261216040000_sec_cr018_draft_autopilot_guard.sql";
const TABLES = ["autopilot_settings", "autopilot_decisions", "autopilot_counters"] as const;
type Table = (typeof TABLES)[number];
const DAY = "2026-12-01";
const OLD_DAY = "2026-11-30";
const NOW = (): string => new Date().toISOString();
const METRICS = Object.keys(AutopilotDayNumbers.shape);

/** The sentences of the migration's guard, one per rule (the drafts guard raises them with errcode 23514). */
const RULE = {
  notOn: /the autopilot is not switched on for this organization, or it is paused/,
  shape: /an approval by the autopilot has a time, no approver and no consent confirmation/,
  validator: /the autopilot approves only a draft whose validator result says passed/,
  person: /the autopilot approves only a draft that no person asked for or edited/,
  germany: /the autopilot does not approve a draft for a company in Germany/,
  blocked: /the autopilot does not approve a draft for a company that is on hold or blocked/,
  noApproval: /a new draft has no approval/,
  junk: /a draft is approved by a person or by the autopilot/,
  changed: /draft field approved_via cannot be changed except with the approval and the revoke/,
  onlyApproved: /only an approved draft records how it was approved/,
  approverRole: /only an active reviewer or admin of the organization can approve a draft/,
  consent: /a draft for a company in Germany needs the recorded consent confirmation before it is approved/,
} as const;

describe.skipIf(!!skipDb)("CR-018 phase F1: the Autopilot tables, autopilot_take and the drafts guard (live, Data API and service role)", () => {
  let h: Harness;
  let orgA = "";
  let orgB = "";
  let orgC = ""; // no Autopilot rows at all: the target of every "insert as somebody else" attempt
  let orgG = ""; // the drafts guard, Autopilot row set per case
  let orgN = ""; // the drafts guard with NO settings row, ever
  let adminA: TestClient;
  let reviewerA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let reviewerG: TestClient;
  let researcherG: TestClient;
  let reviewerN: TestClient;
  let stranger: TestClient; // a person with no membership anywhere
  let anon: TestClient;
  let mark = "";
  let n = 0;
  const orgIds: string[] = [];

  /** A refusal of the database: HTTP 400, a check violation (23514), and the rule it names. */
  const refused = (r: HttpResult, why: string, rule?: RegExp, code = "23514"): void => {
    expect(r.status, `${why}: must be refused (HTTP ${r.status}: ${r.text.slice(0, 240)}). Are the CR-018 migrations applied (${MIGRATIONS})?`).toBe(code === "23514" || code === "23502" ? 400 : 409);
    expect((r.json as { code?: string } | null)?.code, `${why}: error code (${r.text.slice(0, 240)})`).toBe(code);
    if (rule) expect(r.text, `${why}: the refusal names its rule`).toMatch(rule);
    expect(r.text, `${why}: the refusal must not contain draft text`).not.toContain(mark);
  };
  const allowed = (r: HttpResult, why: string): void => {
    expect(r.status, `${why}: must be accepted (HTTP ${r.status}: ${r.text.slice(0, 240)})`).toBeLessThan(300);
  };
  /** A read that gives nothing: a permission error or an empty list, and none of the secrets. */
  const nothingRead = (r: HttpResult, label: string, secrets: readonly string[]): void => {
    const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
    if (r.status === 200) expect(rows.length, `${label}: ${r.text.slice(0, 200)}`).toBe(0);
    else expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
    for (const s of secrets) expect(r.text, `${label} leaked a value`).not.toContain(s);
  };
  /** A write that was not done: a permission error (4xx), or a success answer with no row in it. */
  const notWritten = (r: HttpResult, label: string, secrets: readonly string[]): void => {
    if (r.status < 400) {
      const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
      expect(rows.length, `${label}: HTTP ${r.status} must not return or change a row (${r.text.slice(0, 200)})`).toBe(0);
    } else {
      expect(r.status, `${label}: HTTP ${r.status}`).toBeLessThan(500);
    }
    for (const s of secrets) expect(r.text, `${label} leaked a value`).not.toContain(s);
  };

  const makeOrg = async (prefix: string): Promise<string> => {
    const org = await h.createTestOrg(prefix);
    orgIds.push(org.id);
    return org.id;
  };
  const company = async (org: string, o: { country?: string; status?: string } = {}): Promise<string> => {
    n += 1;
    const r = await h.service("POST", "/companies", { org_id: org, name: `cr018 company ${n}`, domain_normalized: `cr018-${n}-${h.runId}.example`, country: o.country ?? "GB", source_of_record: "test", collected_on: "2026-11-01", status: o.status ?? "RESEARCHED" }, "return=representation");
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`seed company: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const draftBody = (org: string, companyId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    org_id: org,
    company_id: companyId,
    version: 1,
    subject: `Subject ${mark}`,
    segments: [{ type: "statement", text: `You opened a new site ${mark}`, fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }],
    validator_result: { passed: true, failures: [] },
    state: "DRAFT_READY",
    ...over,
  });
  /** A ready draft the SYSTEM asked for (no requester), on a fresh company, unless `over` says otherwise. */
  const draft = async (org: string, o: { country?: string; status?: string; requestedBy?: string | null; companyId?: string } = {}): Promise<{ id: string; companyId: string }> => {
    const companyId = o.companyId ?? (await company(org, o));
    const row = await h.seed<{ id: string }>("drafts", draftBody(org, companyId, o.requestedBy !== undefined ? { requested_by: o.requestedBy } : {}));
    return { id: row.id, companyId };
  };
  const patchDraft = (org: string, id: string, patch: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/drafts?org_id=eq.${org}&id=eq.${id}`, patch, "return=representation");
  const personApprove = (org: string, id: string, by: TestClient, extra: Record<string, unknown> = {}): Promise<HttpResult> => patchDraft(org, id, { state: "APPROVED", approved_by: by.user.id, approved_at: NOW(), ...extra });
  /** The settings row of orgG: made when absent, changed when there. */
  const rowG = async (o: { enabled: boolean; paused?: boolean }): Promise<void> => {
    if (await dbAutopilotSettings(h, orgG)) await setAutopilotRow(h, orgG, o);
    else await seedAutopilotSettings(h, orgG, { enabled: o.enabled, paused: o.paused });
  };
  /** The draft is still exactly as it was made: waiting, with no kind of approval. */
  const untouched = async (org: string, id: string, why: string): Promise<void> => {
    const row = await dbDraftFull(h, org, id);
    expect([row.state, row.approved_via, row.approved_by, row.approved_at], `${why}: nothing was stored`).toEqual(["DRAFT_READY", null, null, null]);
  };
  const tableRows = (table: Table, orgs: readonly string[]): Promise<unknown[]> => {
    const order = table === "autopilot_settings" ? "org_id.asc" : table === "autopilot_decisions" ? "draft_id.asc" : "org_id.asc,day.asc,metric.asc";
    return h.readAdmin(table, `select=*&org_id=in.(${orgs.join(",")})&order=${order}`);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase: null });
    orgA = await makeOrg("ap18a");
    orgB = await makeOrg("ap18b");
    orgC = await makeOrg("ap18c");
    orgG = await makeOrg("ap18g");
    orgN = await makeOrg("ap18n");
    const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]): Promise<TestClient> => h.clientFor(await h.createTestUser(org, roles));
    adminA = await mk(orgA, ["admin"]);
    reviewerA = await mk(orgA, ["reviewer"]);
    researcherA = await mk(orgA, ["researcher"]);
    adminB = await mk(orgB, ["admin"]);
    reviewerG = await mk(orgG, ["reviewer"]);
    researcherG = await mk(orgG, ["researcher"]);
    reviewerN = await mk(orgN, ["reviewer"]);
    stranger = h.clientFor(await h.createTestUser(null, ["reviewer"]));
    anon = h.clientFor(adminA.user, { accessToken: null });
    mark = `ZXMARK${h.runId.replace(/[^a-z0-9]/gi, "")}`;
    // the migrations must be there: a missing one is a FAILURE that names it, not a skip
    for (const t of TABLES) {
      const probe = await h.service("GET", `/${t}?select=org_id&limit=1`);
      if (probe.status !== 200) throw new Error(`the table ${t} is not there (HTTP ${probe.status}): apply ${MIGRATIONS} first`);
    }
    const col = await h.service("GET", "/drafts?select=approved_via&limit=1");
    if (col.status !== 200) throw new Error(`the column drafts.approved_via is not there (HTTP ${col.status}): apply ${MIGRATIONS} first`);
  }, T);

  // =================================================================================================================
  // A. The three tables stay closed
  // =================================================================================================================
  describe("A. the three tables are closed to every caller except the server", () => {
    const seedRows = async (table: Table, org: string): Promise<string[]> => {
      if (table === "autopilot_settings") {
        await seedAutopilotSettings(h, org, { enabled: false });
        return [];
      }
      if (table === "autopilot_decisions") {
        const d = await draft(org);
        await seedDecision(h, org, d.id, { reasons: ["NO_CONTACT"] });
        return [d.id];
      }
      await seedCounter(h, org, OLD_DAY, "released", 2);
      return [];
    };

    for (const table of TABLES) {
      it(`${table}: nobody signed in or signed in as any role reads, inserts, updates or deletes a row (RLS on, no policy, no grant)`, async () => {
        const idsA = await seedRows(table, orgA);
        const idsB = await seedRows(table, orgB);
        const secrets = [orgA, orgB, ...idsA, ...idsB, reviewerA.user.id, adminA.user.id];
        // what a valid insert would look like, aimed at orgC (which has no Autopilot row at all): a write that went through would show there
        const target = await draft(orgC);
        const insertBody: Record<string, unknown> =
          table === "autopilot_settings" ? { org_id: orgC, enabled: true }
          : table === "autopilot_decisions" ? { org_id: orgC, draft_id: target.id, decision: "HELD", reasons: ["NO_CONTACT"], draft_kind: "FIRST", decided_at: NOW(), first_held_at: NOW() }
          : { org_id: orgC, day: DAY, metric: "released", count: 1 };
        const updateBody: Record<string, unknown> = table === "autopilot_settings" ? { enabled: true, companies_per_day: 25 } : table === "autopilot_decisions" ? { band: "LOW", overall: 5 } : { count: 99 };
        const before = await tableRows(table, [orgA, orgB]);
        expect(before.length, "the rows seeded with the secret key are there").toBe(2);
        const callers: [string, TestClient][] = [["anonymous", anon], ["Admin of org A", adminA], ["Reviewer of org A", reviewerA], ["Researcher of org A", researcherA], ["Admin of org B", adminB], ["a person with no organization", stranger]];
        for (const [who, c] of callers) {
          nothingRead(await c.rest("GET", `/${table}?select=*`), `${who}: list`, secrets);
          nothingRead(await c.rest("GET", `/${table}?select=*&org_id=eq.${orgA}`), `${who}: by organization`, secrets);
          notWritten(await c.rest("POST", `/${table}`, insertBody, "return=representation"), `${who}: insert`, secrets);
          notWritten(await c.rest("PATCH", `/${table}?org_id=eq.${orgA}`, updateBody, "return=representation"), `${who}: update`, secrets);
          notWritten(await c.rest("DELETE", `/${table}?org_id=eq.${orgA}`, undefined, "return=representation"), `${who}: delete`, secrets);
        }
        expect(await tableRows(table, [orgA, orgB]), "the tables are exactly as they were").toEqual(before);
        expect(await tableRows(table, [orgC]), "no row was written for another organization").toEqual([]);
      }, T);
    }

    it("the server role reads, inserts and updates these tables but has no delete grant (their rows leave with their organization)", async () => {
      // a row of each table in an organization of its own (orgC must stay free of Autopilot rows for the cases after this one)
      const orgD = await makeOrg("ap18d");
      await seedAutopilotSettings(h, orgD, { enabled: false });
      const d = await draft(orgD);
      await seedDecision(h, orgD, d.id, { reasons: ["NO_CONTACT"] });
      await seedCounter(h, orgD, DAY, "held", 1);
      for (const table of TABLES) {
        const del = await h.service("DELETE", `/${table}?org_id=eq.${orgD}`);
        expect(del.status, `${table}: the server role has no delete grant (HTTP ${del.status}: ${del.text.slice(0, 160)}). This pins the current grants; a retention job that deletes needs a new grant and a change here`).toBeGreaterThanOrEqual(400);
        expect((await tableRows(table, [orgD])).length, `${table}: the row is still there`).toBe(1);
      }
    }, T);
  });

  // =================================================================================================================
  // B. autopilot_take
  // =================================================================================================================
  describe("B. autopilot_take: one atomic statement behind every daily number", () => {
    it("is not executable by anonymous callers or by any signed-in person (and a refused call writes nothing)", async () => {
      const args = { p_org: orgC, p_day: DAY, p_metric: "released", p_limit: 3 };
      for (const [who, c] of [["anonymous", anon], ["Admin of org A", adminA], ["Reviewer of org A", reviewerA], ["Researcher of org A", researcherA], ["Admin of org B", adminB], ["a person with no organization", stranger]] as [string, TestClient][]) {
        const r = await c.rest("POST", "/rpc/autopilot_take", args);
        expect(r.status, `${who}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
        expect(r.status, who).toBeLessThan(500);
        expect(r.text, `${who}: no counter value is returned`).not.toBe("true");
      }
      expect(await dbCounters(h, orgC), "nothing was counted").toEqual([]);
    }, T);

    it("ten calls at the same moment with limit 3 give exactly three true and a counter of 3; later calls are all false", async () => {
      const args = { p_org: orgA, p_day: DAY, p_metric: "queued", p_limit: 3 };
      const answers = await Promise.all(Array.from({ length: 10 }, () => rpcTake(h, args)));
      for (const r of answers) expect([r.status, typeof r.json], r.text.slice(0, 200)).toEqual([200, "boolean"]);
      expect(answers.filter((r) => r.json === true), "exactly three places were given").toHaveLength(3);
      expect(await dbCounters(h, orgA, `&day=eq.${DAY}&metric=eq.queued`), "the counter is exactly the limit").toEqual([{ org_id: orgA, day: DAY, metric: "queued", count: 3 }]);
      for (let i = 0; i < 4; i += 1) expect(await take(h, args), `call ${i + 1} after the limit`).toBe(false);
      expect((await dbCounters(h, orgA, `&day=eq.${DAY}&metric=eq.queued`))[0]?.count, "the counter did not move past the limit").toBe(3);
      // a bigger limit later gives exactly the places that are left
      expect([await take(h, { ...args, p_limit: 5 }), await take(h, { ...args, p_limit: 5 }), await take(h, { ...args, p_limit: 5 })]).toEqual([true, true, false]);
      expect((await dbCounters(h, orgA, `&day=eq.${DAY}&metric=eq.queued`))[0]?.count).toBe(5);
    }, T);

    it("a limit of 0 (or less) gives false and writes NOTHING, not even a zero row", async () => {
      for (const p_limit of [0, -1, -50]) expect(await take(h, { p_org: orgA, p_day: DAY, p_metric: "drafts_written", p_limit }), `limit ${p_limit}`).toBe(false);
      expect(await dbCounters(h, orgA, `&day=eq.${DAY}&metric=eq.drafts_written`), "no row").toEqual([]);
      // and a zero limit does not disturb a counter that exists
      expect(await take(h, { p_org: orgA, p_day: DAY, p_metric: "drafts_written", p_limit: 1 })).toBe(true);
      expect(await take(h, { p_org: orgA, p_day: DAY, p_metric: "drafts_written", p_limit: 0 })).toBe(false);
      expect((await dbCounters(h, orgA, `&day=eq.${DAY}&metric=eq.drafts_written`))[0]?.count).toBe(1);
    }, T);

    it("another metric, another day and another organization are separate counters", async () => {
      expect(await take(h, { p_org: orgB, p_day: DAY, p_metric: "held", p_limit: 1 })).toBe(true);
      expect(await take(h, { p_org: orgB, p_day: DAY, p_metric: "held", p_limit: 1 }), "the same counter is used up").toBe(false);
      expect(await take(h, { p_org: orgB, p_day: "2026-12-02", p_metric: "held", p_limit: 1 }), "another day").toBe(true);
      expect(await take(h, { p_org: orgB, p_day: DAY, p_metric: "released", p_limit: 1 }), "another metric").toBe(true);
      expect(await take(h, { p_org: orgA, p_day: DAY, p_metric: "held", p_limit: 1 }), "another organization").toBe(true);
      expect((await dbCounters(h, orgB, "&day=gte.2026-12-01")).length, "three separate counters").toBe(3);
    }, T);

    it("every metric of the contract can be counted; a made-up metric is refused by the table and writes nothing", async () => {
      for (const metric of METRICS) expect(await take(h, { p_org: orgC, p_day: "2026-12-03", p_metric: metric, p_limit: 1 }), metric).toBe(true);
      expect((await dbCounters(h, orgC, "&day=eq.2026-12-03")).map((c) => c.metric).sort()).toEqual([...METRICS].sort());
      const bad = await rpcTake(h, { p_org: orgC, p_day: "2026-12-03", p_metric: "bogus", p_limit: 3 });
      expect([bad.status, (bad.json as { code?: string } | null)?.code], `a made-up metric: ${bad.text.slice(0, 200)}`).toEqual([400, "23514"]);
      expect((await dbCounters(h, orgC, "&day=eq.2026-12-03")).length, "no row was added").toBe(METRICS.length);
    }, T);
  });

  // =================================================================================================================
  // C. The CHECK constraints
  // =================================================================================================================
  describe("C. the CHECK constraints refuse a wrong value, whoever writes", () => {
    it("autopilot_settings: a band, a number outside its ceiling, a half pause and a pause with a wrong reason are refused on insert and on update", async () => {
      const orgS = await makeOrg("ap18s");
      const base = { org_id: orgS };
      const bad: [string, Record<string, unknown>][] = [
        ["min_band LOW", { min_band: "LOW" }],
        ["min_band in lower case", { min_band: "high" }],
        ["discovery_runs_per_day -1", { discovery_runs_per_day: -1 }],
        ["discovery_runs_per_day 6 (ceiling 5)", { discovery_runs_per_day: 6 }],
        ["companies_per_day -1", { companies_per_day: -1 }],
        ["companies_per_day 26 (ceiling 25)", { companies_per_day: 26 }],
        ["follow_up_after_days 1 (floor 2)", { follow_up_after_days: 1 }],
        ["follow_up_after_days 31 (ceiling 30)", { follow_up_after_days: 31 }],
        ["paused with no reason and no time", { paused: true }],
        ["paused with a reason and no time", { paused: true, pause_reason: "MANUAL" }],
        ["paused with a time and no reason", { paused: true, paused_at: NOW() }],
        ["not paused but a reason and a time", { paused: false, pause_reason: "MANUAL", paused_at: NOW() }],
        ["not paused but a time", { paused: false, paused_at: NOW() }],
        ["paused with a reason that is not one of the two", { paused: true, pause_reason: "OTHER", paused_at: NOW() }],
      ];
      for (const [why, patch] of bad) refused(await h.service("POST", "/autopilot_settings", { ...base, ...patch }, "return=representation"), `insert: ${why}`);
      expect(await dbAutopilotSettings(h, orgS), "nothing was stored by any refused insert").toBeNull();

      // the legal edges are accepted: the smallest and the largest numbers, both bands, a pause with its pair, and the reason SAFETY
      allowed(await h.service("POST", "/autopilot_settings", { ...base, min_band: "MEDIUM", discovery_runs_per_day: 5, companies_per_day: 25, follow_up_after_days: 30 }, "return=representation"), "the largest numbers and MEDIUM");
      allowed(await patchAutopilotSettings(h, orgS, { min_band: "HIGH", discovery_runs_per_day: 0, companies_per_day: 0, follow_up_after_days: 2 }), "the smallest numbers");
      allowed(await patchAutopilotSettings(h, orgS, { paused: true, pause_reason: "SAFETY", paused_at: NOW() }), "a pause with its reason and time");
      allowed(await patchAutopilotSettings(h, orgS, { paused: false, pause_reason: null, paused_at: null }), "a resume clears both");

      const settled = await dbAutopilotSettings(h, orgS);
      for (const [why, patch] of bad) {
        // an UPDATE of the pause pair needs the other half too, so a half pause is refused from either side
        const r = await patchAutopilotSettings(h, orgS, patch);
        refused(r, `update: ${why}`);
      }
      expect(await dbAutopilotSettings(h, orgS), "no refused update changed the row").toEqual(settled);
    }, T);

    it("autopilot_decisions: the pair rule (RELEASED has no reason, HELD has one), the thirteen reasons of the contract and no other, the band, the score and the kind", async () => {
      const d1 = await draft(orgA);
      const now = NOW();
      const row = (over: Record<string, unknown>): Record<string, unknown> => ({ org_id: orgA, draft_id: d1.id, decision: "HELD", reasons: ["NO_CONTACT"], draft_kind: "FIRST", decided_at: now, first_held_at: now, ...over });
      const bad: [string, Record<string, unknown>, string?][] = [
        ["a decision that is neither RELEASED nor HELD", { decision: "MAYBE" }],
        ["RELEASED with a reason", { decision: "RELEASED", first_held_at: null }],
        ["RELEASED with a first-held time", { decision: "RELEASED", reasons: [] }],
        ["HELD with no reason", { reasons: [] }],
        ["HELD with no first-held time", { first_held_at: null }],
        ["a reason that is not in the list", { reasons: ["LOOKS_BAD"] }],
        ["a reason in lower case", { reasons: ["no_contact"] }],
        ["one good and one made-up reason", { reasons: ["NO_CONTACT", "LOOKS_BAD"] }],
        ["a band that is not HIGH, MEDIUM or LOW", { band: "GREAT" }],
        ["an overall score below 0", { overall: -1 }],
        ["an overall score above 100", { overall: 101 }],
        ["a draft kind that is neither FIRST nor FOLLOW_UP", { draft_kind: "SECOND" }],
      ];
      for (const [why, over] of bad) refused(await h.service("POST", "/autopilot_decisions", row(over), "return=representation"), why);
      expect(await dbDecision(h, orgA, d1.id), "no refused insert stored a row").toBeNull();

      // all thirteen reasons of the contract at once are accepted (the list in the table is exactly the contract's)
      const all = await h.service("POST", "/autopilot_decisions", row({ reasons: [...AUTOPILOT_HOLD_REASONS] }), "return=representation");
      allowed(all, "all thirteen reasons");
      expect([...((await dbDecision(h, orgA, d1.id))?.reasons ?? [])].sort(), "the stored reasons are the contract's list").toEqual([...AUTOPILOT_HOLD_REASONS].sort());
      expect(AUTOPILOT_HOLD_REASONS, "the contract still has thirteen reasons (a new one needs a table change and a line here)").toHaveLength(13);
      // each single reason is accepted on its own draft
      for (const reason of AUTOPILOT_HOLD_REASONS) {
        const d = await draft(orgA);
        allowed(await h.service("POST", "/autopilot_decisions", row({ draft_id: d.id, reasons: [reason] }), "return=representation"), `the single reason ${reason}`);
      }
      // the legal edges of a score and a kind, and a released decision
      const e1 = await draft(orgA);
      const e2 = await draft(orgA);
      const e3 = await draft(orgA);
      allowed(await h.service("POST", "/autopilot_decisions", row({ draft_id: e1.id, band: "LOW", overall: 0, draft_kind: "FOLLOW_UP" }), "return=representation"), "overall 0, band LOW, FOLLOW_UP");
      allowed(await h.service("POST", "/autopilot_decisions", row({ draft_id: e2.id, band: "HIGH", overall: 100 }), "return=representation"), "overall 100, band HIGH");
      allowed(await h.service("POST", "/autopilot_decisions", row({ draft_id: e3.id, decision: "RELEASED", reasons: [], first_held_at: null, band: "MEDIUM", overall: 63 }), "return=representation"), "a RELEASED decision");

      // one decision per draft, and a decision needs a draft that exists
      refused(await h.service("POST", "/autopilot_decisions", row({}), "return=representation"), "a second decision for the same draft", /duplicate key|already exists|unique/i, "23505");
      refused(await h.service("POST", "/autopilot_decisions", row({ draft_id: randomUUID() }), "return=representation"), "a decision for a draft that does not exist", /foreign key|violates/i, "23503");

      // updates keep the pair rule: the held draft above cannot lose its reasons, its time, or be released with them still set
      const upd = (patch: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/autopilot_decisions?org_id=eq.${orgA}&draft_id=eq.${d1.id}`, patch, "return=representation");
      refused(await upd({ reasons: [] }), "update: a HELD decision loses its reasons");
      refused(await upd({ first_held_at: null }), "update: a HELD decision loses its time");
      refused(await upd({ decision: "RELEASED" }), "update: released with reasons and a time still set");
      refused(await upd({ reasons: ["LOOKS_BAD"] }), "update: a made-up reason");
      refused(await upd({ band: "GREAT" }), "update: a made-up band");
      refused(await upd({ overall: 101 }), "update: a score above 100");
      allowed(await upd({ decision: "RELEASED", reasons: [], first_held_at: null }), "update: HELD to RELEASED the way the product does it");
      expect((await dbDecision(h, orgA, d1.id))?.decision).toBe("RELEASED");
    }, T);

    it("autopilot_counters: the thirteen metrics of the contract and no other, a count of 0 or more, one row per organization, day and metric", async () => {
      expect(METRICS, "the contract's metric names (the table's list must be the same thirteen)").toEqual(["discovery_runs", "companies_started", "drafts_written", "released", "held", "queued", "follow_ups_requested", "searches_queued", "contacts_found", "replies_read", "answers_written", "handed_over", "meetings_booked"]);
      for (const metric of METRICS) allowed(await h.service("POST", "/autopilot_counters", { org_id: orgA, day: "2026-12-04", metric, count: 1 }, "return=representation"), `the metric ${metric}`);
      for (const [why, over] of [["a made-up metric", { metric: "bogus" }], ["a metric in upper case", { metric: "RELEASED" }], ["a negative count", { count: -1 }]] as [string, Record<string, unknown>][]) {
        refused(await h.service("POST", "/autopilot_counters", { org_id: orgA, day: "2026-12-05", metric: "released", count: 1, ...over }, "return=representation"), why);
      }
      expect(await dbCounters(h, orgA, "&day=eq.2026-12-05"), "no refused insert stored a row").toEqual([]);
      refused(await h.service("POST", "/autopilot_counters", { org_id: orgA, day: "2026-12-04", metric: "released", count: 1 }, "return=representation"), "a second row for the same organization, day and metric", /duplicate key|already exists|unique/i, "23505");
      const upd = (patch: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/autopilot_counters?org_id=eq.${orgA}&day=eq.2026-12-04&metric=eq.released`, patch, "return=representation");
      refused(await upd({ count: -1 }), "update: a negative count");
      refused(await upd({ metric: "bogus" }), "update: a made-up metric");
      allowed(await upd({ count: 0 }), "update: a count of 0");
    }, T);
  });

  // =================================================================================================================
  // D. The drafts guard on the real table
  // =================================================================================================================
  describe("D. the drafts guard: the system's approval and the person's, on the real table", () => {
    it("(a) refused with no settings row, with Autopilot off and with it paused; nothing is stored", async () => {
      const none = await draft(orgN);
      refused(await approveAsAutopilot(h, orgN, none.id), "no settings row for the organization", RULE.notOn);
      await untouched(orgN, none.id, "no settings row");

      const d = await draft(orgG);
      await rowG({ enabled: false });
      refused(await approveAsAutopilot(h, orgG, d.id), "Autopilot is off", RULE.notOn);
      await untouched(orgG, d.id, "Autopilot off");
      await rowG({ enabled: true, paused: true });
      refused(await approveAsAutopilot(h, orgG, d.id), "Autopilot is on but paused", RULE.notOn);
      await untouched(orgG, d.id, "Autopilot paused");
      // the settings row of ANOTHER organization does not count: orgC has no settings row, orgG has one
      const other = await draft(orgC);
      refused(await approveAsAutopilot(h, orgC, other.id), "the settings row of ANOTHER organization is not this organization's", RULE.notOn);
    }, T);

    it("(b) accepted with Autopilot on and not paused: a time, no approver, no consent, a passed check, a draft the system asked for, a company that is not blocked", async () => {
      await rowG({ enabled: true, paused: false });
      const d = await draft(orgG);
      const r = await approveAsAutopilot(h, orgG, d.id);
      allowed(r, "the system approves a clean system draft");
      const row = await dbDraftFull(h, orgG, d.id);
      expect([row.state, row.approved_via, row.approved_by, row.consent_confirmed_by, row.consent_confirmed_at, row.requested_by]).toEqual(["APPROVED", "autopilot", null, null, null, null]);
      expect(Date.parse(row.approved_at ?? ""), "an approval time is stored").toBeGreaterThan(0);
      // a company in another country and another allowed status are fine too
      for (const country of ["FR", "US", "IE"]) allowed(await approveAsAutopilot(h, orgG, (await draft(orgG, { country })).id), `a company in ${country}`);
      for (const status of ["RESEARCHED", "NEEDS_RESOLUTION", "IMPORTED"]) allowed(await approveAsAutopilot(h, orgG, (await draft(orgG, { status })).id), `a company with status ${status}`);
    }, T);

    it("(c) refused for every defect: an approver, a consent record, no time, a check that did not pass, a draft a person asked for, Germany, and each blocked company status", async () => {
      await rowG({ enabled: true, paused: false });
      const person = reviewerG.user.id;
      const cases: [string, Record<string, unknown>, RegExp][] = [
        ["an approver is named", { approved_by: person }, RULE.shape],
        ["a consent confirmer is named", { consent_confirmed_by: person }, RULE.shape],
        ["a consent time is set", { consent_confirmed_at: NOW() }, RULE.shape],
        ["the approval has no time", { approved_at: null }, RULE.shape],
        ["the check did not pass", { validator_result: { passed: false, failures: [] } }, RULE.validator],
        ["the check result has no verdict", { validator_result: { failures: [] } }, RULE.validator],
      ];
      for (const [why, over, rule] of cases) {
        const d = await draft(orgG);
        refused(await approveAsAutopilot(h, orgG, d.id, over), why, rule);
        await untouched(orgG, d.id, why);
      }
      const asked = await draft(orgG, { requestedBy: person });
      refused(await approveAsAutopilot(h, orgG, asked.id), "a person asked for this draft", RULE.person);
      await untouched(orgG, asked.id, "a person asked for it");

      const de = await draft(orgG, { country: "DE" });
      refused(await approveAsAutopilot(h, orgG, de.id), "the company is in Germany", RULE.germany);
      await untouched(orgG, de.id, "Germany");
      // the person's consent does not unlock it for the system: the consent columns are refused for the system too
      refused(await approveAsAutopilot(h, orgG, de.id, { consent_confirmed_by: person, consent_confirmed_at: NOW() }), "Germany with a recorded consent is still not the system's to approve", RULE.shape);

      for (const status of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"]) {
        const d = await draft(orgG, { status });
        refused(await approveAsAutopilot(h, orgG, d.id), `the company is ${status}`, RULE.blocked);
        await untouched(orgG, d.id, status);
      }
      // a company that became blocked AFTER the draft was written is caught at the moment of the approval
      const later = await draft(orgG);
      const upd = await h.service("PATCH", `/companies?org_id=eq.${orgG}&id=eq.${later.companyId}`, { status: "SUPPRESSED" });
      expect(upd.status, "the company is suppressed after its draft was written").toBeLessThan(300);
      refused(await approveAsAutopilot(h, orgG, later.id), "the company was suppressed after the draft was written", RULE.blocked);
    }, T);

    it("(d) approved_via cannot be set on insert, cannot hold a junk value, and never changes after the approval except when a revoked draft goes back to the queue", async () => {
      await rowG({ enabled: true, paused: false });
      const c = await company(orgG);
      refused(await h.service("POST", "/drafts", draftBody(orgG, c, { approved_via: "autopilot" }), "return=representation"), "insert with approved_via autopilot", RULE.noApproval);
      refused(await h.service("POST", "/drafts", draftBody(orgG, c, { approved_via: "person" }), "return=representation"), "insert with approved_via person", RULE.noApproval);
      for (const junk of ["robot", "AUTOPILOT", ""]) refused(await h.service("POST", "/drafts", draftBody(orgG, c, { approved_via: junk }), "return=representation"), `insert with the junk value ${JSON.stringify(junk)}`, RULE.junk);
      expect((await h.readAdmin("drafts", `select=id&org_id=eq.${orgG}&company_id=eq.${c}`)).length, "no refused insert stored a draft").toBe(0);

      const waiting = await draft(orgG);
      for (const value of ["autopilot", "person", "robot"]) refused(await patchDraft(orgG, waiting.id, { approved_via: value }), `a waiting draft gets approved_via ${value} without being approved`, value === "robot" ? RULE.junk : RULE.changed);
      await untouched(orgG, waiting.id, "approved_via set on a waiting draft");

      const sys = await draft(orgG);
      allowed(await approveAsAutopilot(h, orgG, sys.id), "the system approves");
      refused(await patchDraft(orgG, sys.id, { approved_via: "person" }), "the system's approval becomes a person's", RULE.changed);
      refused(await patchDraft(orgG, sys.id, { approved_via: null }), "the system's approval loses its mark", RULE.changed);
      expect((await dbDraftFull(h, orgG, sys.id)).approved_via, "still the system's approval").toBe("autopilot");

      // a PERSON's approval cannot be relabelled either way
      const byPerson = await draft(orgG);
      allowed(await personApprove(orgG, byPerson.id, reviewerG), "a person approves");
      expect((await dbDraftFull(h, orgG, byPerson.id)).approved_via, "a person's approval leaves approved_via empty").toBeNull();
      refused(await patchDraft(orgG, byPerson.id, { approved_via: "autopilot" }), "a person's approval becomes the system's", RULE.changed);
      refused(await patchDraft(orgG, byPerson.id, { approved_via: "person" }), "a person's approval gets a mark afterwards", RULE.changed);
      expect((await dbDraftFull(h, orgG, byPerson.id)).approved_via).toBeNull();

      // the revoke: the mark stays while REVOKED, may not stay when the draft is a waiting draft again, and is cleared by the one legal move
      allowed(await patchDraft(orgG, sys.id, { state: "REVOKED" }), "the approval is revoked");
      expect((await dbDraftFull(h, orgG, sys.id)).approved_via, "a revoked draft keeps its mark").toBe("autopilot");
      refused(await patchDraft(orgG, sys.id, { state: "DRAFT_READY", approved_by: null, approved_at: null }), "back to the queue with the mark still set", RULE.onlyApproved);
      allowed(await patchDraft(orgG, sys.id, { state: "DRAFT_READY", approved_by: null, approved_at: null, approved_via: null, consent_confirmed_by: null, consent_confirmed_at: null }), "back to the queue with the mark cleared");
      await untouched(orgG, sys.id, "revoked and back in the queue");
      allowed(await approveAsAutopilot(h, orgG, sys.id), "the system may approve the same draft again after a revoke while Autopilot is on");
    }, T);

    it("(e) a person's approval is unchanged: a non-member and a Researcher are refused, Germany needs the recorded consent, a valid Reviewer approval is accepted with approved_via empty", async () => {
      await rowG({ enabled: true, paused: false });
      const d1 = await draft(orgG);
      refused(await personApprove(orgG, d1.id, stranger), "an approver who is no member of the organization", RULE.approverRole);
      refused(await personApprove(orgG, d1.id, researcherG), "an approver who holds only the Researcher role", RULE.approverRole);
      await untouched(orgG, d1.id, "refused person approvals");
      allowed(await personApprove(orgG, d1.id, reviewerG), "a Reviewer approves");
      expect(await dbDraftFull(h, orgG, d1.id)).toMatchObject({ state: "APPROVED", approved_via: null, approved_by: reviewerG.user.id });

      const de = await draft(orgG, { country: "DE" });
      refused(await personApprove(orgG, de.id, reviewerG), "Germany without the recorded consent", RULE.consent);
      allowed(await personApprove(orgG, de.id, reviewerG, { consent_confirmed_by: reviewerG.user.id, consent_confirmed_at: NOW() }), "Germany with the recorded consent");
      expect((await dbDraftFull(h, orgG, de.id)).approved_via, "a person's approval in Germany carries no mark").toBeNull();

      // the person's path does not depend on the Autopilot row: with Autopilot off or paused, and in an organization that never had a row
      await rowG({ enabled: false });
      allowed(await personApprove(orgG, (await draft(orgG)).id, reviewerG), "a person approves while Autopilot is off");
      await rowG({ enabled: true, paused: true });
      allowed(await personApprove(orgG, (await draft(orgG)).id, reviewerG), "a person approves while Autopilot is paused");
      expect(await dbAutopilotSettings(h, orgN), "orgN never had a settings row").toBeNull();
      const noRow = await draft(orgN);
      allowed(await personApprove(orgN, noRow.id, reviewerN), "a person approves in an organization with no settings row");
      expect((await dbDraftFull(h, orgN, noRow.id)).approved_via).toBeNull();
    }, T);

    it("(f) an approved draft is not blocked because Autopilot was switched off or paused in between: delivery, revoke and void still work; a NEW approval does not", async () => {
      await rowG({ enabled: true, paused: false });
      const toExport = await draft(orgG);
      const toRevoke = await draft(orgG);
      const toVoid = await draft(orgG);
      for (const d of [toExport, toRevoke, toVoid]) allowed(await approveAsAutopilot(h, orgG, d.id), "the system approves");
      await rowG({ enabled: false });
      allowed(await patchDraft(orgG, toExport.id, { state: "EXPORTED", exported_at: NOW() }), "APPROVED to EXPORTED with Autopilot switched OFF");
      expect(await dbDraftFull(h, orgG, toExport.id)).toMatchObject({ state: "EXPORTED", approved_via: "autopilot", approved_by: null });
      await rowG({ enabled: true, paused: true });
      allowed(await patchDraft(orgG, toRevoke.id, { state: "REVOKED" }), "APPROVED to REVOKED while Autopilot is PAUSED");
      allowed(await patchDraft(orgG, toVoid.id, { state: "VOIDED" }), "APPROVED to VOIDED while Autopilot is PAUSED");
      // with it off or paused a new approval is still refused
      refused(await approveAsAutopilot(h, orgG, (await draft(orgG)).id), "a new approval while paused", RULE.notOn);
      await rowG({ enabled: false });
      refused(await approveAsAutopilot(h, orgG, (await draft(orgG)).id), "a new approval while off", RULE.notOn);
    }, T);
  });

  // =================================================================================================================
  // E. Clean up
  // =================================================================================================================
  describe("E. nothing is left behind", () => {
    it("deleting a test organization removes its Autopilot rows (a cascade): the server role cannot delete them any other way", async () => {
      const orgX = await makeOrg("ap18x");
      await seedAutopilotSettings(h, orgX, { enabled: false });
      const d = await draft(orgX);
      await seedDecision(h, orgX, d.id, { reasons: ["NO_CONTACT"] });
      await seedCounter(h, orgX, DAY, "held", 1);
      const mine = (): Promise<number[]> => Promise.all(TABLES.map(async (t) => (await tableRows(t, [orgX])).length));
      expect(await mine(), "the three rows are there").toEqual([1, 1, 1]);
      const del = await h.service("DELETE", `/organizations?id=eq.${orgX}`);
      expect([200, 204], `the organization is deleted (HTTP ${del.status})`).toContain(del.status);
      expect(await mine(), "the three rows went with the organization").toEqual([0, 0, 0]);
      orgIds.splice(orgIds.indexOf(orgX), 1);
    }, T);
  });

  afterAll(async () => {
    const ids = [...orgIds];
    await h?.cleanup();
    // after the harness removed everything: no Autopilot row of a test organization is left
    if (!h || ids.length === 0) return;
    for (const t of TABLES) {
      const rows = await h.readAdmin(t, `select=org_id&org_id=in.(${ids.join(",")})`);
      expect(rows.length, `${t}: no row of a test organization is left after the cleanup`).toBe(0);
    }
  }, T);
});
