/**
 * CR014-PS15: Permissions: all roles read; Researcher, Reviewer and Admin may score; the guard blocks writes from a signed-in user. Plan: PS-AC15
 * (project-docs/cr014-persona-scoring.md section 8, case 15). Design section 3 (routes and roles) and section 6 (the new table is written by the server only).
 *
 * Layer 1 (always runs, offline): the roles of the product are exactly admin, researcher and reviewer, so "Researcher, Reviewer and Admin may score" means
 * every role of a member may score; the request body of a scoring carries nothing a client could use to claim a role or an organization; no answer shape
 * has a permission field; and (static, pending until the files exist) every persona route checks the session before it touches the database, and the
 * persona table is deny-by-default in its migration (row security on, no write grant or write policy for a signed-in user).
 * Layer 2 (live, route and database): skipped until CR014_READY=1. All four kinds of member read a score; each of them starts a scoring; a person with no
 * organization is refused as for every other route; no session gets 401 on all three routes and starts nothing; and through the Data API, with a signed-in
 * user's own token, the score table cannot be written, changed or emptied (an insert is refused, a change and a delete have no effect) and shows nothing
 * of another organization.
 *
 * The live guard itself (trigger and grants in the migration) is WS-SEC's own test; the database checks here are the acceptance-level view of it.
 *
 * Test name -> requirement
 *   "CR014-PS15 layer 1: ..."   PS-AC15  (contract)
 *   "CR014-PS15 static: ..."    PS-AC15  NFR-SEC-1  (route files and migration, pending until they exist)
 *   "CR014-PS15 layer 2: ..."   PS-AC15  NFR-SEC-1  (route and database)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Role } from "../../lib/contracts/status";
import { PersonaScoreView, PersonaTaskStatus, ScorePersonasInput, canScorePersonas } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import { NO_SUCH_UUID, REPO_ROOT, seedScenario, walkFiles, type Scenario } from "../support/m5";
import {
  cr014SkipReason, dbScoreRows, getPersonaScores, getPersonaScoresRaw, getPersonaTaskRaw, makePersonaWorld, personaAuditRows, personaRouteFiles, schemaKeyPaths, scorePersonas, scorePersonasRaw,
  type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS15", skip);

describe("CR014-PS15 layer 1: the roles and what a request can carry", () => {
  it("CR014-PS15 layer 1: the product has exactly three roles, and the design lets each of them score (so no member role is left out)", () => {
    expect([...Role.options].sort()).toEqual(["admin", "researcher", "reviewer"]);
    // design section 3: POST is for Researcher, Reviewer and Admin: the whole set. A fourth role would need its own refusal case.
    const mayScore = ["researcher", "reviewer", "admin"];
    for (const r of Role.options) expect(mayScore).toContain(r);
  });

  it("CR014-PS15 layer 1: whether a draft can be scored depends on its state alone, not on who asks", () => {
    expect(canScorePersonas.length).toBe(1);
  });

  it("CR014-PS15 layer 1: the request body of a scoring carries nothing: a role, an organization or a draft id sent by a client is dropped", () => {
    expect(ScorePersonasInput.parse({})).toEqual({});
    expect(ScorePersonasInput.parse({ role: "admin", org_id: "00000000-0000-4000-8000-000000000000", draft_id: "x", user_id: "y", force: true })).toEqual({});
  });

  it("CR014-PS15 layer 1: no answer shape has a permission, an organization or a user field", () => {
    for (const [name, schema] of [["PersonaScoreView", PersonaScoreView], ["PersonaTaskStatus", PersonaTaskStatus]] as const) {
      expect(schemaKeyPaths(schema).filter((k) => /permission|org|user_role|allowed_roles|member|owner|actor/i.test(k)), name).toEqual([]);
    }
  });
});

describe("CR014-PS15 static: route files and the migration (pending until they exist)", () => {
  const routes = personaRouteFiles();
  const migrations = walkFiles(path.join(REPO_ROOT, "supabase", "migrations"), (f) => f.endsWith(".sql"))
    .map((f) => ({ path: path.relative(REPO_ROOT, f).split(path.sep).join("/"), text: readFileSync(f, "utf8") }))
    .filter((f) => /draft_persona_scores/i.test(f.text));

  const POST_AND_GET = (text: string): Record<string, string> => {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const out: Record<string, string> = {};
    // both forms: `export async function GET` and the project's `export const GET = handle(...)`
    for (const m of code.matchAll(/export\s+(?:(?:async\s+)?function\s+|const\s+)(GET|POST)\b/g)) {
      const rest = code.slice(m.index! + 1);
      const next = rest.search(/\nexport\s/);
      out[m[1]] = next < 0 ? rest : rest.slice(0, next);
    }
    return out;
  };

  it.skipIf(routes.length === 0)("CR014-PS15 static: each persona route checks the session or the role before it reads or writes anything", () => {
    for (const f of routes) {
      const handlers = POST_AND_GET(f.text);
      expect(Object.keys(handlers).length, `${f.path} exports GET or POST`).toBeGreaterThan(0);
      for (const [method, body] of Object.entries(handlers)) {
        const guard = body.search(/\brequire(User|Role)\s*\(/);
        expect(guard, `${f.path} ${method} checks the session`).toBeGreaterThanOrEqual(0);
        const touch = body.search(/\b(from|rpc)\s*\(|\bsupabase\b|\bservice\w*\s*\(|\bscorePersonas?\w*\s*\(|\bstartPersona\w*\s*\(|\bgetPersona\w*\s*\(/);
        if (touch >= 0) expect(guard, `${f.path} ${method}: the check comes before the first read or write`).toBeLessThan(touch);
      }
    }
  });
  if (routes.length === 0) {
    it.skip("PENDING: the persona routes are not in this checkout yet (WS-BE); the session check starts by itself when app/api/drafts/**/persona-scores/**/route.ts exists", () => { /* skipped */ });
  }

  it.skipIf(migrations.length === 0)("CR014-PS15 static: the persona table is deny-by-default in its migrations: row security on, no write for a signed-in user", () => {
    const sql = migrations.map((m) => m.text.replace(/--.*$/gm, "")).join("\n").toLowerCase();
    expect(sql, "row level security is switched on for the table").toMatch(/alter\s+table\s+(public\.)?draft_persona_scores\s+enable\s+row\s+level\s+security/);
    const grants = [...sql.matchAll(/grant\s+([^;]*?)\s+on\s+(?:table\s+)?(?:public\.)?draft_persona_scores\s+to\s+([^;]*);/g)];
    for (const g of grants) {
      if (/\b(anon|authenticated|public)\b/.test(g[2])) expect(g[1], `a grant to ${g[2]}`).not.toMatch(/\b(insert|update|delete|all|truncate)\b/);
    }
    const policies = [...sql.matchAll(/create\s+policy\s+[^;]*?on\s+(?:public\.)?draft_persona_scores\s+([^;]*);/g)];
    for (const p of policies) expect(p[1], "a policy that lets a signed-in user write").not.toMatch(/for\s+(insert|update|delete|all)/);
  });
  if (migrations.length === 0) {
    it.skip("PENDING: no migration for draft_persona_scores is in this checkout yet (WS-BE / WS-SEC); the deny-by-default check starts by itself when one exists", () => { /* skipped */ });
  }
});

describe.skipIf(!!skip)("CR014-PS15 layer 2: who may read, who may score, and what the database refuses", () => {
  let h: Harness;
  let a: PersonaWorld;
  let b: PersonaWorld;
  let stranger: TestClient; // signed in, no organization
  let anon: TestClient; // no session
  let reading: Scenario; // scored by the reviewer; read by everybody
  let neverScored: Scenario;
  const scoring: Record<string, Scenario> = {};

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await makePersonaWorld(h, "cr014ps15a");
    b = await makePersonaWorld(h, "cr014ps15b", { offer: false });
    stranger = h.clientFor(await h.createTestUser(null, []));
    anon = h.clientFor(a.admin.user, { accessToken: null });
    reading = await seedScenario(a, { draft: {} });
    neverScored = await seedScenario(a, { draft: {} });
    for (const who of ["admin", "reviewer", "researcher", "both"]) scoring[who] = await seedScenario(a, { draft: {} });
    await scorePersonas(a.reviewer, reading.draftId!);
  }, 500_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS15 layer 2: admin, reviewer, researcher and the person with both roles all read the score and the 'not scored yet' answer", async () => {
    for (const [name, user] of [["admin", a.admin], ["reviewer", a.reviewer], ["researcher", a.researcher], ["both", a.both]] as const) {
      expect((await getPersonaScores(user, reading.draftId!)).state, `${name} reads a result`).toBe("READY");
      const fresh = await getPersonaScores(user, neverScored.draftId!);
      expect([fresh.state, fresh.result, fresh.scorings_used], `${name} reads a draft never scored`).toEqual(["NOT_SCORED", null, 0]);
    }
  });

  it("CR014-PS15 layer 2: admin, reviewer, researcher and the person with both roles each start a scoring, and each gets a result", async () => {
    for (const [name, user] of [["admin", a.admin], ["reviewer", a.reviewer], ["researcher", a.researcher], ["both", a.both]] as const) {
      const { view } = await scorePersonas(user, scoring[name].draftId!);
      expect(view.state, name).toBe("READY");
      expect(view.scorings_used, name).toBe(1);
    }
    const denied = (await personaAuditRows(h, a.org.id)).filter((r) => r.action === "ROLE_DENIED");
    expect(denied.length, "no ROLE_DENIED row: nobody was refused for a role").toBe(0);
  }, 300_000);

  it("CR014-PS15 layer 2: a signed-in person with no organization is refused on all three routes, as on every other route", async () => {
    for (const res of [await getPersonaScoresRaw(stranger, reading.draftId!), await scorePersonasRaw(stranger, reading.draftId!), await getPersonaTaskRaw(stranger, NO_SUCH_UUID)]) {
      expectApiError(res, 404, "ORG_NOT_FOUND");
    }
  });

  it("CR014-PS15 layer 2: no session gets 401 on all three routes and nothing is started", async () => {
    const before = (await personaAuditRows(h, a.org.id)).length;
    for (const [name, res] of [
      ["GET persona-scores", await getPersonaScoresRaw(anon, reading.draftId!)],
      ["POST persona-scores", await scorePersonasRaw(anon, neverScored.draftId!)],
      ["GET task", await getPersonaTaskRaw(anon, NO_SUCH_UUID)],
    ] as const) expect(res.status, `${name}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toBe(401);
    expect((await personaAuditRows(h, a.org.id)).length, "nothing was written").toBe(before);
    expect((await getPersonaScores(a.reviewer, neverScored.draftId!)).state, "the draft is still not scored").toBe("NOT_SCORED");
  });

  it("CR014-PS15 layer 2: the task route answers 404 for a task that is not there, for a member of the organization", async () => {
    expectCrossOrgDenied(await getPersonaTaskRaw(a.admin, NO_SUCH_UUID));
  });

  it("CR014-PS15 layer 2: through the Data API a signed-in user sees no score row of another organization, and an organization-less user sees none at all", async () => {
    const mine = await dbScoreRows(h, a.org.id, reading.draftId!);
    expect(mine.length, "the scoring left a row (ASSUMPTION: table draft_persona_scores with org_id and draft_id; the migration must exist)").toBeGreaterThanOrEqual(1);
    for (const [name, user, orgId] of [["b admin", b.admin, a.org.id], ["b reviewer", b.reviewer, a.org.id], ["stranger", stranger, a.org.id]] as const) {
      const res = await user.rest("GET", `/draft_persona_scores?select=*&org_id=eq.${orgId}`);
      if (res.status === 200) expect(res.json, `${name} reads rows of another organization`).toEqual([]);
      else expect([401, 403, 404], `${name}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toContain(res.status);
    }
    for (const [name, user] of [["a admin", a.admin], ["a reviewer", a.reviewer], ["a researcher", a.researcher]] as const) {
      const res = await user.rest("GET", "/draft_persona_scores?select=org_id");
      if (res.status === 200) for (const row of res.json as { org_id: string }[]) expect(row.org_id, `${name} sees a row of another organization`).toBe(a.org.id);
      else expect([401, 403, 404], `${name}: HTTP ${res.status}`).toContain(res.status);
    }
  });

  it("CR014-PS15 layer 2: with their own token a user cannot add, change or delete a score (an insert is refused; a change and a delete have no effect)", async () => {
    const before = await dbScoreRows(h, a.org.id, reading.draftId!);
    expect(before.length).toBeGreaterThanOrEqual(1);
    const forged: Record<string, unknown> = { ...before[0] };
    delete forged.id;
    for (const [name, user] of [["admin", a.admin], ["reviewer", a.reviewer], ["researcher", a.researcher], ["both", a.both]] as const) {
      // ASSUMPTION about column names: the row is a copy of a real one, so a refusal is the guard's and not a typo. A copy that clashes with a unique key is also a refusal.
      const ins = await user.rest("POST", "/draft_persona_scores", forged, "return=minimal");
      expect(ins.status, `insert as ${name} (HTTP ${ins.status})`).toBeGreaterThanOrEqual(400);
      await user.rest("PATCH", `/draft_persona_scores?draft_id=eq.${reading.draftId}`, { state: "FAILED", result: null }, "return=minimal");
      await user.rest("DELETE", `/draft_persona_scores?draft_id=eq.${reading.draftId}`, undefined, "return=minimal");
    }
    expect(await dbScoreRows(h, a.org.id, reading.draftId!), "the rows are exactly as the server left them").toEqual(before);
    const view = await getPersonaScores(a.reviewer, reading.draftId!);
    expect(view.state, "and the person still sees the result").toBe("READY");
    expect(view.result).not.toBeNull();
  });

  it("CR014-PS15 layer 2: another organization's user cannot change or delete A's scores either", async () => {
    const before = await dbScoreRows(h, a.org.id, reading.draftId!);
    for (const user of [b.admin, b.reviewer]) {
      await user.rest("PATCH", `/draft_persona_scores?draft_id=eq.${reading.draftId}`, { state: "FAILED" }, "return=minimal");
      await user.rest("DELETE", `/draft_persona_scores?draft_id=eq.${reading.draftId}`, undefined, "return=minimal");
    }
    expect(await dbScoreRows(h, a.org.id, reading.draftId!)).toEqual(before);
  });
});
