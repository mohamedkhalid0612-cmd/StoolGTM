/**
 * LIVE tests for persona scoring storage (WS-SEC CR-014; PS-AC11, PS-AC12, PS-AC13, PS-AC15, PS-AC16; NFR-SEC-1/2, ERR-CO-025).
 *
 * TWO GROUPS, each skipped with a printed reason when what it needs is missing (a skip is never a pass):
 *   1. "the server reads and writes, the guard refuses" (Data API). Needs the three Supabase variables AND the WS-BE migration
 *      supabase/migrations/20261211010000_be_cr014_draft_persona_scores.sql applied (the table). The guard tests also need the WS-SEC migration
 *      supabase/migrations/20261211030000_sec_cr014_persona_scores_guard.sql applied; without it they SKIP with a printed reason (a probe decides).
 *      Proves: NO signed-in user, of any role or organization, and no anonymous caller, reads, inserts, updates or deletes a scoring through the Data API; the service role can
 *      insert PENDING and move it to READY with a result, but cannot change a READY or FAILED row, cannot make an impossible move, cannot delete while the draft exists, cannot attach
 *      a scoring to another organization's draft or to a version the draft does not have, cannot score a draft that is not scoreable or not the newest version, cannot insert a 4th attempt,
 *      and two inserts of the same (draft, attempt) cannot both succeed; scoring never changes any column of the drafts row; deleting an organization still removes its scorings.
 *   2. "routes" (the running app). Needs APP_BASE_URL too AND the WS-BE routes merged. Proves: 401 without a session, another organization's draft is 404 identical to an id that does
 *      not exist (and nothing is written), a body that names other ids, a result or a band is never used, and the routes accept no way to change or delete a scoring.
 *      NOTE: one test POSTs a real scoring request for a seeded draft of the test organization. With AI_PROVIDER=mock this costs nothing; with the development queue it writes one
 *      queue task. The coordinator decides when to run it.
 *
 * The coordinator runs this file after the WS-BE and WS-SEC CR-014 migrations are applied (which needs the owner's yes) and the routes are merged. Rows are seeded with the secret key
 * in test organizations only (tests/support refuses anything else); the harness deletes everything in afterAll. Scorings are never deleted by hand: the guard refuses that, so they go
 * with their organization (a cascade), which is itself one of the tests. THE AUTHOR COULD NOT RUN THIS FILE (no credentials in the work area); the first live run is the first proof.
 *
 * ASSUMPTIONS (from the task brief and lib/contracts/persona-score.ts; adapt here if WS-BE differs):
 *   - draft_persona_scores(id, org_id, draft_id, draft_version, attempt 1..3, state PENDING|READY|FAILED, result jsonb, failure text, prompt_version, requested_by, automatic, task_id,
 *     created_at, scored_at, unique (draft_id, attempt)); draft_id and org_id reference drafts and organizations WITH ON DELETE CASCADE.
 *   - a scoring is inserted as PENDING first, then moved to READY (with result and scored_at) or FAILED (with failure).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computePersonaResult, PERSONA_CRITERIA, PERSONA_SCORE_MAX_PER_VERSION, PersonaScoreProposal } from "@/lib/contracts/persona-score";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";

const skipDb = skipReason(false);
const skipApp = skipReason(true);
announceSkip("rls-cr014 (Data API and guard)", skipDb);
announceSkip("rls-cr014 (routes)", skipApp);

const TABLE = "draft_persona_scores";
const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";
const NOW = () => new Date().toISOString();
const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"];

interface World {
  h: Harness;
  orgA: string;
  orgB: string;
  adminA: TestClient;
  researcherA: TestClient;
  reviewerA: TestClient;
  adminB: TestClient;
  reviewerB: TestClient;
  researcherB: TestClient;
  mark: string;
  /** A fresh DRAFT_READY draft (its own company, version 1, so it is the newest version) in the given organization. */
  seedDraft(org: string, over?: Record<string, unknown>): Promise<{ id: string; companyId: string; version: number }>;
  /** A computed result (the contract's own function), with the marker in a comment. */
  result(rating?: number): Record<string, unknown>;
  pending(org: string, draft: { id: string; version: number }, attempt?: number, over?: Record<string, unknown>): Record<string, unknown>;
  insert(body: Record<string, unknown>): Promise<HttpResult>;
  /** Inserts a PENDING scoring and returns its id; throws when it is refused. */
  start(org: string, draft: { id: string; version: number }, attempt?: number, over?: Record<string, unknown>): Promise<string>;
  patch(org: string, id: string, body: Record<string, unknown>): Promise<HttpResult>;
  row(id: string): Promise<Record<string, unknown>>;
  rowsOf(draftId: string): Promise<Record<string, unknown>[]>;
  draftRow(id: string): Promise<Record<string, unknown>>;
}

async function world(prefix: string): Promise<World> {
  const h = createHarness(live!, { appBase });
  const orgA = (await h.createTestOrg(`${prefix}a`)).id;
  const orgB = (await h.createTestOrg(`${prefix}b`)).id;
  const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]) => h.clientFor(await h.createTestUser(org, roles));
  const adminA = await mk(orgA, ["admin"]);
  const researcherA = await mk(orgA, ["researcher"]);
  const reviewerA = await mk(orgA, ["reviewer"]);
  const adminB = await mk(orgB, ["admin"]);
  const reviewerB = await mk(orgB, ["reviewer"]);
  const researcherB = await mk(orgB, ["researcher"]);
  const mark = `ZXMARK${h.runId.replace(/[^a-z0-9]/gi, "")}`;
  let companies = 0;
  const company = async (org: string) => {
    companies += 1;
    const r = await h.service("POST", "/companies", { org_id: org, name: `cr014 company ${companies}`, domain_normalized: `cr014-${companies}-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation");
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`seed company: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const seedDraft: World["seedDraft"] = async (org, over = {}) => {
    const companyId = await company(org);
    const body = { org_id: org, company_id: companyId, version: 1, subject: `Subject ${mark}`, segments: [{ type: "statement", text: `You opened a new site ${mark}`, fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }], validator_result: { passed: true, failures: [] }, state: "DRAFT_READY", ...over };
    const r = await h.service("POST", "/drafts", body, "return=representation");
    const row = Array.isArray(r.json) ? (r.json[0] as { id?: string; version?: number } | undefined) : undefined;
    if (!row?.id) throw new Error(`seed draft: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return { id: row.id, companyId, version: row.version ?? (body.version as number) };
  };
  const result: World["result"] = (rating = 4) =>
    JSON.parse(
      JSON.stringify(
        computePersonaResult(
          PersonaScoreProposal.parse({
            personas: ROLES.map((role) => ({ role, role_from: "ICP", priority: "Finding new clients", concern: "Generic messages", ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating })), comment: `Clear enough ${mark}` })),
          }),
        ),
      ),
    );
  const pending: World["pending"] = (org, draft, attempt = 1, over = {}) => ({ org_id: org, draft_id: draft.id, draft_version: draft.version, attempt, state: "PENDING", prompt_version: "persona-v1-test", automatic: false, ...over });
  const insert: World["insert"] = (body) => h.service("POST", `/${TABLE}`, body, "return=representation");
  const start: World["start"] = async (org, draft, attempt = 1, over = {}) => {
    const r = await insert(pending(org, draft, attempt, over));
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`start scoring: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const patch: World["patch"] = (org, id, body) => h.service("PATCH", `/${TABLE}?id=eq.${id}&org_id=eq.${org}`, body, "return=representation");
  const row: World["row"] = async (id) => ((await h.readAdmin(TABLE, `select=*&id=eq.${id}`))[0] ?? {}) as Record<string, unknown>;
  const rowsOf: World["rowsOf"] = (draftId) => h.readAdmin(TABLE, `select=*&draft_id=eq.${draftId}&order=attempt.asc`);
  const draftRow: World["draftRow"] = async (id) => ((await h.readAdmin("drafts", `select=*&id=eq.${id}`))[0] ?? {}) as Record<string, unknown>;
  return { h, orgA, orgB, adminA, researcherA, reviewerA, adminB, reviewerB, researcherB, mark, seedDraft, result, pending, insert, start, patch, row, rowsOf, draftRow };
}

// =====================================================================================================================
// 1. Data API and the guard trigger
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-014 persona scores: users have no access, the server writes, the guard refuses (live, Data API)", () => {
  let w: World;
  let table = false;
  let guard = false;

  /** The guard answers with a check violation (23514, HTTP 400) and never echoes the result, a comment or a draft text. A unique or foreign key violation (409) is also a refusal. */
  const refused = (r: HttpResult, label: string, code: "23514" | "any" = "23514") => {
    expect(r.status, `${label} must be refused (HTTP ${r.status}: ${r.text.slice(0, 160)}). Are the CR-014 migrations applied?`).toBeGreaterThanOrEqual(400);
    expect(r.status, label).toBeLessThan(500);
    expect(r.text, `${label}: the refusal must not contain persona or draft text`).not.toContain(w.mark);
    if (code === "23514" && r.status === 400 && r.json && typeof r.json === "object") expect((r.json as { code?: string }).code, label).toBe("23514");
  };
  const allowed = (r: HttpResult, label: string) => expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBeLessThan(300);
  /** The guard tests need the table and the WS-SEC migration; a skip prints its reason in beforeAll. */
  const needGuard = (ctx: { skip: () => void }) => {
    if (!table || !guard) ctx.skip();
    return table && guard;
  };

  beforeAll(async () => {
    w = await world("cr014db");
    table = (await w.h.service("GET", `/${TABLE}?select=id&limit=1`)).status === 200;
    if (table) {
      // A scoring that carries a version its draft does not have can only be refused by the guard (no constraint covers it).
      const probe = await w.seedDraft(w.orgA);
      const r = await w.insert(w.pending(w.orgA, { id: probe.id, version: probe.version + 7 }));
      guard = r.status >= 400;
    }
    if (!table) console.warn(`[rls-cr014] table ${TABLE} not found (the WS-BE CR-014 migration is not applied): every Data API test SKIPS`);
    else if (!guard) console.warn("[rls-cr014] the WS-SEC guard is NOT applied (a scoring with a wrong draft version was accepted): the guard tests SKIP until supabase/migrations/20261211030000_sec_cr014_persona_scores_guard.sql is applied");
  }, 240_000);

  afterAll(async () => {
    await w?.h.cleanup(); // scorings go with their organization (the guard allows the cascade)
  }, 180_000);

  // ---- no user read, no user write (PS-AC15) --------------------------------------------------------------------------
  const nothingRead = (r: HttpResult, label: string, secrets: string[]) => {
    const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
    expect(r.status === 200 ? rows.length : r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBe(r.status === 200 ? 0 : r.status);
    if (r.status !== 200) expect(r.status, label).toBeGreaterThanOrEqual(400);
    for (const s of secrets) expect(r.text, `${label} leaked ${s}`).not.toContain(s);
  };
  it("no member of ANY role reads a scoring through the Data API: not their own organization's rows, not by id, not by draft, not the result or the comments", async (ctx) => {
    if (!table) return ctx.skip();
    const a = await w.seedDraft(w.orgA);
    const b = await w.seedDraft(w.orgB);
    const idA = await w.start(w.orgA, a);
    const idB = await w.start(w.orgB, b);
    if (guard) {
      allowed(await w.patch(w.orgA, idA, { state: "READY", result: w.result(), scored_at: NOW() }), "READY for the read test");
      allowed(await w.patch(w.orgB, idB, { state: "READY", result: w.result(), scored_at: NOW() }), "READY for the read test (B)");
    }
    for (const c of [w.adminA, w.researcherA, w.reviewerA, w.adminB, w.reviewerB, w.researcherB]) {
      const who = `${c.user.roles.join("+")} of ${c.user.orgId === w.orgA ? "A" : "B"}`;
      const secrets = [idA, idB, a.id, b.id, w.mark, w.reviewerA.user.id];
      nothingRead(await c.rest("GET", `/${TABLE}?select=id,org_id,state`), `${who}: list`, secrets);
      nothingRead(await c.rest("GET", `/${TABLE}?select=*`), `${who}: select *`, secrets);
      nothingRead(await c.rest("GET", `/${TABLE}?select=id&id=eq.${idA}`), `${who}: by id`, secrets);
      nothingRead(await c.rest("GET", `/${TABLE}?select=id&draft_id=eq.${a.id}`), `${who}: by draft`, secrets);
      nothingRead(await c.rest("GET", `/${TABLE}?select=result,failure`), `${who}: result and failure`, secrets);
      nothingRead(await c.rest("GET", `/${TABLE}?select=requested_by,task_id`), `${who}: user and task ids`, secrets);
    }
  });
  it("a request with no session (anon) reads nothing either", async (ctx) => {
    if (!table) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const r = await w.h.clientFor(w.adminA.user, { accessToken: null }).rest("GET", `/${TABLE}?select=*`);
    nothingRead(r, "anon: select *", [id, d.id, w.mark]);
  });
  it("no user session (admin, reviewer, researcher) and no anonymous caller can insert, update or delete a scoring: every write goes through the server", async (ctx) => {
    if (!table) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const before = await w.row(id);
    const count = async () => (await w.rowsOf(d.id)).length;
    const rows = await count();
    const callers = [w.adminA, w.reviewerA, w.researcherA, w.h.clientFor(w.adminA.user, { accessToken: null })];
    for (const c of callers) {
      const who = c.user.roles.join("+");
      const ins = await c.rest("POST", `/${TABLE}`, w.pending(w.orgA, d, 2, { requested_by: c.user.id }));
      expect(ins.status, `insert by ${who}`).toBeGreaterThanOrEqual(400);
      const upd = await c.rest("PATCH", `/${TABLE}?id=eq.${id}`, { state: "READY", result: w.result(), scored_at: NOW() }, "return=representation");
      expect(upd.text, "an update must return no row").not.toContain(id);
      const del = await c.rest("DELETE", `/${TABLE}?id=eq.${id}`, undefined, "return=representation");
      expect(del.text, "a delete must return no row").not.toContain(id);
    }
    expect(await w.row(id)).toEqual(before);
    expect(await count()).toBe(rows);
  });

  // ---- the guard: what the service role may and may not do ---------------------------------------------------------------
  it("the service role can insert PENDING, move it to READY with a result, and then read it back; the numbers are what was stored (control: the guard is not total)", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d, 1, { requested_by: w.researcherA.user.id });
    const result = w.result(5);
    allowed(await w.patch(w.orgA, id, { state: "READY", result, scored_at: NOW() }), "PENDING -> READY with a result");
    const r = await w.row(id);
    expect(r.state).toBe("READY");
    expect(r.result).toEqual(result);
    expect((r.result as { band: string }).band).toBe("HIGH");
    const failed = await w.start(w.orgA, d, 2);
    allowed(await w.patch(w.orgA, failed, { state: "FAILED", failure: "The scoring did not return a usable answer." }), "PENDING -> FAILED with a reason");
    expect((await w.row(failed)).state).toBe("FAILED");
    allowed(await w.patch(w.orgA, (await w.start(w.orgA, d, 3)), { task_id: crypto.randomUUID(), prompt_version: "persona-v1-test-b" }), "a PENDING row may get its task id and prompt version (the dev queue)");
  });
  it("a READY row is final: the result, the draft, the version, the organization, the attempt, the prompt version, the requester, the scored time and the state cannot change, and a refusal repeats no text", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const other = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d, 1, { requested_by: w.reviewerA.user.id });
    const stored = w.result(4);
    allowed(await w.patch(w.orgA, id, { state: "READY", result: stored, scored_at: NOW() }), "READY");
    const before = await w.row(id);
    const changed = w.result(1);
    const leak = `ZX-LEAK-${w.h.runId}`;
    const attempts: [string, Record<string, unknown>][] = [
      ["result", { result: changed }],
      ["result with a leak marker", { result: { ...stored, band: "HIGH", personas: [{ comment: leak }] } }],
      ["result to null", { result: null }],
      ["band inside the result", { result: { ...(stored as object), band: "HIGH", overall: 100 } }],
      ["draft_id", { draft_id: other.id }],
      ["draft_version", { draft_version: d.version + 1 }],
      ["org_id", { org_id: w.orgB }],
      ["attempt", { attempt: 2 }],
      ["prompt_version", { prompt_version: "persona-v9" }],
      ["requested_by", { requested_by: w.adminA.user.id }],
      ["requested_by to null", { requested_by: null }],
      ["scored_at", { scored_at: "2020-01-01T00:00:00.000Z" }],
      ["automatic", { automatic: true }],
      ["task_id", { task_id: crypto.randomUUID() }],
      ["failure", { failure: "late failure" }],
      ["state back to PENDING", { state: "PENDING", result: null, scored_at: null }],
      ["state to FAILED", { state: "FAILED", result: null, failure: "x reason" }],
    ];
    for (const [label, body] of attempts) refused(await w.patch(w.orgA, id, body), `READY row: ${label}`);
    expect(await w.row(id)).toEqual(before);
  });
  it("a FAILED row is final too: it cannot become READY or PENDING, and its reason cannot be rewritten", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    allowed(await w.patch(w.orgA, id, { state: "FAILED", failure: "The AI answer was not usable." }), "FAILED");
    const before = await w.row(id);
    refused(await w.patch(w.orgA, id, { state: "READY", failure: null, result: w.result(), scored_at: NOW() }), "FAILED -> READY");
    refused(await w.patch(w.orgA, id, { state: "PENDING", failure: null }), "FAILED -> PENDING");
    refused(await w.patch(w.orgA, id, { failure: "A different reason" }), "FAILED reason rewritten");
    expect(await w.row(id)).toEqual(before);
  });
  it("impossible moves and inconsistent rows are refused: READY without a result or with a malformed one, FAILED without a reason or with a result, PENDING with a result", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const good = w.result();
    const bad: [string, Record<string, unknown>][] = [
      ["READY with no result", { state: "READY", scored_at: NOW() }],
      ["READY with a null result", { state: "READY", result: null, scored_at: NOW() }],
      ["READY with a string result", { state: "READY", result: "great", scored_at: NOW() }],
      ["READY with an array result", { state: "READY", result: [good], scored_at: NOW() }],
      ["READY with four readers", { state: "READY", result: { ...good, personas: (good.personas as unknown[]).slice(1) }, scored_at: NOW() }],
      ["READY with six readers", { state: "READY", result: { ...good, personas: [...(good.personas as unknown[]), (good.personas as unknown[])[0]] }, scored_at: NOW() }],
      ["READY with an unknown band", { state: "READY", result: { ...good, band: "EXCELLENT" }, scored_at: NOW() }],
      ["READY with a fractional overall", { state: "READY", result: { ...good, overall: 77.5 }, scored_at: NOW() }],
      ["READY with an overall above 100", { state: "READY", result: { ...good, overall: 101 }, scored_at: NOW() }],
      ["READY with a text overall", { state: "READY", result: { ...good, overall: "78" }, scored_at: NOW() }],
      ["READY with a failure too", { state: "READY", result: good, failure: "x reason", scored_at: NOW() }],
      ["FAILED with no reason", { state: "FAILED" }],
      ["FAILED with a blank reason", { state: "FAILED", failure: "   " }],
      ["FAILED with a result", { state: "FAILED", failure: "x reason", result: good }],
      ["PENDING with a result", { result: good }],
      ["PENDING with a failure", { failure: "x reason" }],
      ["PENDING with a scored time", { scored_at: NOW() }],
    ];
    for (const [label, body] of bad) refused(await w.patch(w.orgA, id, body), label);
    const r = await w.row(id);
    expect([r.state, r.result ?? null, r.failure ?? null, r.scored_at ?? null]).toEqual(["PENDING", null, null, null]);
  });
  it("a scoring cannot be inserted as READY or FAILED, or with a result, a failure or a scored time: it starts PENDING", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    refused(await w.insert(w.pending(w.orgA, d, 1, { state: "READY", result: w.result(), scored_at: NOW() })), "insert as READY");
    refused(await w.insert(w.pending(w.orgA, d, 1, { state: "FAILED", failure: "x reason" })), "insert as FAILED");
    refused(await w.insert(w.pending(w.orgA, d, 1, { result: w.result() })), "insert PENDING with a result");
    expect(await w.rowsOf(d.id)).toEqual([]);
  });
  it("identity never changes while PENDING either: org_id, draft_id, draft_version, attempt, and the requester once it is set", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const other = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d, 1, { requested_by: w.researcherA.user.id });
    const before = await w.row(id);
    refused(await w.patch(w.orgA, id, { org_id: w.orgB }), "org_id changed");
    refused(await w.patch(w.orgA, id, { draft_id: other.id }), "draft_id changed to another draft of the same organization");
    refused(await w.patch(w.orgA, id, { draft_version: d.version + 1 }), "draft_version changed");
    refused(await w.patch(w.orgA, id, { attempt: 3 }), "attempt changed (to reset or skip the limit)");
    refused(await w.patch(w.orgA, id, { requested_by: w.reviewerA.user.id }), "requested_by changed once set");
    expect(await w.row(id)).toEqual(before);
  });
  it("a scoring cannot be deleted while its draft exists (deleting a row by hand would reset the three-scorings limit); nothing is lost", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const done = await w.start(w.orgA, d, 2);
    allowed(await w.patch(w.orgA, done, { state: "READY", result: w.result(), scored_at: NOW() }), "READY");
    for (const target of [id, done]) {
      const del = await w.h.service("DELETE", `/${TABLE}?id=eq.${target}&org_id=eq.${w.orgA}`, undefined, "return=representation");
      refused(del, `delete ${target === id ? "PENDING" : "READY"} row`);
    }
    expect((await w.rowsOf(d.id)).map((r) => r.id).sort()).toEqual([id, done].sort());
  });
  it("deleting an organization still removes its scorings (the cascade is allowed: retention and erasure keep working)", async (ctx) => {
    if (!needGuard(ctx)) return;
    const orgC = (await w.h.createTestOrg("cr014c")).id;
    const d = await w.seedDraft(orgC);
    const id = await w.start(orgC, d);
    allowed(await w.patch(orgC, id, { state: "READY", result: w.result(), scored_at: NOW() }), "READY in the doomed organization");
    const del = await w.h.service("DELETE", `/organizations?id=eq.${orgC}`);
    expect([200, 204], `deleting the organization failed (HTTP ${del.status}: ${del.text.slice(0, 160)}). Does draft_persona_scores reference drafts and organizations WITH ON DELETE CASCADE?`).toContain(del.status);
    expect(await w.h.readAdmin(TABLE, `select=id&id=eq.${id}`)).toEqual([]);
    expect(await w.h.readAdmin("drafts", `select=id&id=eq.${d.id}`)).toEqual([]);
  });

  // ---- the guard: a scoring belongs to one version of one draft of the same organization (P6, PS-AC11) -----------------------
  it("a scoring cannot be attached to another organization's draft, in either direction, or to a draft that does not exist", async (ctx) => {
    if (!needGuard(ctx)) return;
    const a = await w.seedDraft(w.orgA);
    const b = await w.seedDraft(w.orgB);
    refused(await w.insert(w.pending(w.orgB, a)), "org B's id on org A's draft");
    refused(await w.insert(w.pending(w.orgA, b)), "org A's id on org B's draft");
    refused(await w.insert(w.pending(w.orgA, { id: NO_SUCH_ID, version: 1 })), "a draft that does not exist");
    expect(await w.rowsOf(a.id)).toEqual([]);
    expect(await w.rowsOf(b.id)).toEqual([]);
    allowed(await w.insert(w.pending(w.orgA, a)), "control: the right organization works");
  });
  it("a scoring must carry the version of its draft: a lower or a higher number is refused, and so is a version that does not exist", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    for (const v of [d.version + 1, d.version + 5, 99]) refused(await w.insert(w.pending(w.orgA, { id: d.id, version: v })), `draft_version ${v}`);
    expect(await w.rowsOf(d.id)).toEqual([]);
    allowed(await w.insert(w.pending(w.orgA, d)), "control: the draft's own version works");
  });
  it("only a draft that passed its checks and is still open is scored: NEEDS_RESOLUTION, REJECTED, VOIDED and EXPORTED are refused; DRAFT_READY and APPROVED are fine (P8)", async (ctx) => {
    if (!needGuard(ctx)) return;
    const needs = await w.seedDraft(w.orgA, { state: "NEEDS_RESOLUTION", validator_result: { passed: false, failures: [{ rule: "V3", segment: 0, message: "x" }] } });
    const rejected = await w.seedDraft(w.orgA);
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${rejected.id}&org_id=eq.${w.orgA}`, { state: "REJECTED", rejection_reason: "Wrong fact" }, "return=representation"), "reject the seed");
    const voided = await w.seedDraft(w.orgA);
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${voided.id}&org_id=eq.${w.orgA}`, { state: "VOIDED" }, "return=representation"), "void the seed");
    const approved = await w.seedDraft(w.orgA);
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${approved.id}&org_id=eq.${w.orgA}`, { state: "APPROVED", approved_by: w.reviewerA.user.id, approved_at: NOW() }, "return=representation"), "approve the seed");
    const exported = await w.seedDraft(w.orgA);
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${exported.id}&org_id=eq.${w.orgA}`, { state: "APPROVED", approved_by: w.reviewerA.user.id, approved_at: NOW() }, "return=representation"), "approve the seed to export");
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${exported.id}&org_id=eq.${w.orgA}`, { state: "EXPORTED" }, "return=representation"), "export the seed");
    for (const [label, d] of [["NEEDS_RESOLUTION", needs], ["REJECTED", rejected], ["VOIDED", voided], ["EXPORTED", exported]] as const) refused(await w.insert(w.pending(w.orgA, d)), `scoring a ${label} draft`);
    allowed(await w.insert(w.pending(w.orgA, approved)), "an APPROVED draft may be scored");
    const ready = await w.seedDraft(w.orgA);
    allowed(await w.insert(w.pending(w.orgA, ready)), "a DRAFT_READY draft may be scored");
  });
  it("only the newest version of a draft is scored; an older version keeps the score it had and cannot get another (PS-AC9)", async (ctx) => {
    if (!needGuard(ctx)) return;
    const v1 = await w.seedDraft(w.orgA);
    const oldScore = await w.start(w.orgA, v1);
    allowed(await w.patch(w.orgA, oldScore, { state: "READY", result: w.result(3), scored_at: NOW() }), "the first version is scored while it is the newest");
    const v2 = await w.h.service("POST", "/drafts", { org_id: w.orgA, company_id: v1.companyId, version: 2, subject: "Edited", segments: [{ type: "question", text: "Are you hiring?", fact_ids: [] }], validator_result: { passed: true, failures: [] }, state: "DRAFT_READY" }, "return=representation");
    const v2id = (v2.json as { id?: string }[] | null)?.[0]?.id;
    expect(v2id, `seed version 2: HTTP ${v2.status} ${v2.text.slice(0, 160)}`).toBeTruthy();
    refused(await w.insert(w.pending(w.orgA, v1, 2)), "a second scoring of the older version");
    allowed(await w.insert(w.pending(w.orgA, { id: v2id!, version: 2 }, 1)), "the newest version is scored");
    expect((await w.row(oldScore)).state).toBe("READY"); // the old version keeps its score
  });
  it("the person who asked must be an active member of the same organization (a user of another organization cannot be recorded), and may be left out for the automatic scoring", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    refused(await w.insert(w.pending(w.orgA, d, 1, { requested_by: w.adminB.user.id })), "requested_by of another organization");
    refused(await w.insert(w.pending(w.orgA, d, 1, { requested_by: NO_SUCH_ID })), "requested_by that is nobody");
    allowed(await w.insert(w.pending(w.orgA, d, 1, { requested_by: null, automatic: true })), "the automatic scoring records nobody");
    allowed(await w.insert(w.pending(w.orgA, d, 2, { requested_by: w.reviewerA.user.id })), "a member of the organization");
  });

  // ---- the limit and the race (P5) -----------------------------------------------------------------------------------------
  it("a version is scored at most three times: attempts 1 to 3 work, a 4th and an attempt 0 are refused", async (ctx) => {
    if (!needGuard(ctx)) return;
    expect(PERSONA_SCORE_MAX_PER_VERSION).toBe(3);
    const d = await w.seedDraft(w.orgA);
    for (let n = 1; n <= PERSONA_SCORE_MAX_PER_VERSION; n++) allowed(await w.insert(w.pending(w.orgA, d, n)), `attempt ${n}`);
    refused(await w.insert(w.pending(w.orgA, d, 4)), "attempt 4");
    refused(await w.insert(w.pending(w.orgA, d, 0)), "attempt 0");
    refused(await w.insert(w.pending(w.orgA, d, 99)), "attempt 99");
    expect((await w.rowsOf(d.id)).map((r) => r.attempt)).toEqual([1, 2, 3]);
  });
  it("two inserts of the same (draft, attempt) cannot both succeed, even at the same moment (the unique constraint is the only race guard)", async (ctx) => {
    if (!table) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const sequential = await w.insert(w.pending(w.orgA, d, 1));
    allowed(sequential, "first insert");
    const second = await w.insert(w.pending(w.orgA, d, 1));
    refused(second, "second insert of the same attempt", "any");
    expect(second.status, "a duplicate is 409 (unique violation) or 400 (check)").toBeGreaterThanOrEqual(400);
    const racing = await w.seedDraft(w.orgA);
    const results = await Promise.all([w.insert(w.pending(w.orgA, racing, 1, { requested_by: w.researcherA.user.id })), w.insert(w.pending(w.orgA, racing, 1, { requested_by: w.reviewerA.user.id }))]);
    const ok = results.filter((r) => r.status < 300).length;
    expect(ok, `exactly one of two simultaneous inserts may win (got HTTP ${results.map((r) => r.status).join(" and ")})`).toBe(1);
    for (const r of results.filter((x) => x.status >= 300)) {
      expect(r.status, "the loser is a conflict, not a server error").toBe(409);
      expect((r.json as { code?: string } | null)?.code).toBe("23505");
    }
    expect((await w.rowsOf(racing.id)).length).toBe(1);
  });

  // ---- scoring never touches the draft (PS-AC6, PS-AC16) ---------------------------------------------------------------------------
  it("scoring a draft never changes any column of its drafts row, nor any other draft of the organization (advisory only: no state, no approval, no text, no version)", async (ctx) => {
    if (!needGuard(ctx)) return;
    const d = await w.seedDraft(w.orgA);
    const bystander = await w.seedDraft(w.orgA);
    const before = await w.draftRow(d.id);
    const bystanderBefore = await w.draftRow(bystander.id);
    expect(before.state).toBe("DRAFT_READY");
    const first = await w.start(w.orgA, d, 1, { requested_by: w.reviewerA.user.id });
    allowed(await w.patch(w.orgA, first, { state: "READY", result: w.result(1), scored_at: NOW() }), "a LOW result");
    const second = await w.start(w.orgA, d, 2);
    allowed(await w.patch(w.orgA, second, { state: "FAILED", failure: "The AI answer was not usable." }), "a failed attempt");
    await w.start(w.orgA, d, 3);
    expect(await w.draftRow(d.id), "the drafts row is byte for byte the same").toEqual(before);
    expect(await w.draftRow(bystander.id)).toEqual(bystanderBefore);
    // and a LOW score does not stop the draft from being approved by the database either (the score is not a gate)
    allowed(await w.h.service("PATCH", `/drafts?id=eq.${d.id}&org_id=eq.${w.orgA}`, { state: "APPROVED", approved_by: w.reviewerA.user.id, approved_at: NOW() }, "return=representation"), "approve a draft whose newest score is LOW");
    expect((await w.draftRow(d.id)).state).toBe("APPROVED");
  });
  it("the table has no column the app could mistake for a decision: no state of the draft, no approval, no text of the draft (the draft text is never copied here)", async (ctx) => {
    if (!table) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const columns = Object.keys(await w.row(id));
    for (const bad of ["subject", "segments", "evidence", "approved_by", "approved_at", "rejection_reason", "validator_result", "draft_state"]) expect(columns, bad).not.toContain(bad);
  });
});

// =====================================================================================================================
// 2. The routes (needs the running app and the merged WS-BE routes)
// =====================================================================================================================
describe.skipIf(!!skipApp)("CR-014 persona score routes: sessions, cross-organization 404, nothing from the body, no way to change or delete (live, needs WS-BE merged)", () => {
  let w: World;
  let routes = false;

  const rowCount = async (org: string) => (await w.h.readAdmin(TABLE, `select=id&org_id=eq.${org}`)).length;

  beforeAll(async () => {
    w = await world("cr014rt");
    const probe = await w.seedDraft(w.orgA);
    routes = (await w.adminA.app("GET", `/api/drafts/${probe.id}/persona-scores`)).status === 200;
    if (!routes) console.warn("[rls-cr014] GET /api/drafts/[id]/persona-scores is not 200 for an admin: the WS-BE routes are not merged or the migrations are not applied; route tests SKIP");
  }, 240_000);

  afterAll(async () => {
    await w?.h.cleanup();
  }, 180_000);

  it("a request with no session gets 401 on every persona route", async (ctx) => {
    if (!routes) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const calls: [string, string][] = [["GET", `/api/drafts/${d.id}/persona-scores`], ["POST", `/api/drafts/${d.id}/persona-scores`], ["GET", `/api/drafts/persona-scores/${NO_SUCH_ID}`]];
    for (const [method, path] of calls) {
      const res = await fetch(`${appBase}${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("a signed-in person with no organization is refused (404 ORG_NOT_FOUND) before anything is looked up", async (ctx) => {
    if (!routes) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const loner = w.h.clientFor(await w.h.createTestUser(null, []));
    for (const [method, path] of [["GET", `/api/drafts/${d.id}/persona-scores`], ["POST", `/api/drafts/${d.id}/persona-scores`], ["GET", `/api/drafts/persona-scores/${NO_SUCH_ID}`]] as const) {
      expectApiError(await loner.app(method, path, method === "POST" ? {} : undefined), 404, "ORG_NOT_FOUND");
    }
    expect(await rowCount(w.orgA)).toBe(0);
  });

  it("another organization's draft is 404, identical to an id that does not exist, on GET and POST; nothing is written in either organization (NFR-SEC-2, PS-AC11)", async (ctx) => {
    if (!routes) return ctx.skip();
    const a = await w.seedDraft(w.orgA);
    const beforeA = await rowCount(w.orgA);
    const beforeB = await rowCount(w.orgB);
    for (const c of [w.adminB, w.reviewerB, w.researcherB]) {
      expectCrossOrgDenied(await c.app("GET", `/api/drafts/${a.id}/persona-scores`), await c.app("GET", `/api/drafts/${NO_SUCH_ID}/persona-scores`));
      expectCrossOrgDenied(await c.app("POST", `/api/drafts/${a.id}/persona-scores`, {}), await c.app("POST", `/api/drafts/${NO_SUCH_ID}/persona-scores`, {}));
    }
    expect(await rowCount(w.orgA)).toBe(beforeA);
    expect(await rowCount(w.orgB)).toBe(beforeB);
  });

  it("a body that names other drafts, another organization, a result or a band is never used: whatever the POST does, org B and the other draft stay untouched, and a stored result is never the one sent", async (ctx) => {
    if (!routes) return ctx.skip();
    const mine = await w.seedDraft(w.orgA);
    const theirs = await w.seedDraft(w.orgB);
    const forged = w.result(5);
    const beforeB = await rowCount(w.orgB);
    const res = await w.reviewerA.app("POST", `/api/drafts/${mine.id}/persona-scores`, { draft_id: theirs.id, org_id: w.orgB, draft_version: 9, attempt: 3, state: "READY", band: "HIGH", overall: 100, result: forged, personas: (forged as { personas: unknown }).personas });
    expect(res.status, `the POST must not be a server error (${res.text.slice(0, 160)})`).toBeLessThan(500);
    expect(await rowCount(w.orgB), "nothing is written for org B").toBe(beforeB);
    expect(await w.rowsOf(theirs.id)).toEqual([]);
    for (const r of await w.rowsOf(mine.id)) {
      expect(r.org_id).toBe(w.orgA);
      expect(r.draft_version).toBe(mine.version);
      expect(r.state === "READY" ? r.result : null, "a stored result is computed by the server, never the body's").not.toEqual(forged);
      expect(r.attempt, "the attempt number is the server's, not the body's").toBe(1);
    }
  });

  it("no route changes or deletes a scoring: PUT, PATCH and DELETE are refused and a scoring that exists is unchanged", async (ctx) => {
    if (!routes) return ctx.skip();
    const d = await w.seedDraft(w.orgA);
    const id = await w.start(w.orgA, d);
    const before = await w.row(id);
    for (const c of [w.adminA, w.reviewerA]) {
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        for (const path of [`/api/drafts/${d.id}/persona-scores`, `/api/drafts/${d.id}/persona-scores/${id}`, `/api/drafts/persona-scores/${id}`]) {
          const res = await c.app(method, path, method === "DELETE" ? undefined : { state: "READY", result: w.result() });
          expect(res.status, `${method} ${path} must not succeed (got ${res.status})`).toBeGreaterThanOrEqual(400);
        }
      }
    }
    expect(await w.row(id)).toEqual(before);
  });
});
