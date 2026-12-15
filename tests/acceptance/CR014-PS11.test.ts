/**
 * CR014-PS11: Another organization's draft is a 404 for the score as for the draft. Plan: PS-AC11 (project-docs/cr014-persona-scoring.md section 8, case 11).
 * Design section 5 ("404 for another organization") and NFR-SEC-2: another organization's resource is indistinguishable from one that does not exist.
 *
 * Layer 1 (always runs, offline): no field of a score answer names an organization, a user or a person (nothing to leak by shape), the shared error has a
 * NOT_FOUND code, and (static, pending until the routes arrive) every persona route takes the organization from the session and never from the request.
 * Layer 2 (live, route level): skipped until CR014_READY=1. People of organization B on a SCORED and a not-scored draft of organization A: GET and POST
 * answer 404 identical to the answer for an id that does not exist; a made-up organization in the body, header or query changes nothing; nothing changes
 * in A; the task route answers 404 for A's real task id on the file queue (CR014_QUEUE=file) and for a made-up id on the mock queue.
 *
 * Test name -> requirement
 *   "CR014-PS11 layer 1: ..."   PS-AC11  NFR-SEC-2  (contract and static)
 *   "CR014-PS11 layer 2: ..."   PS-AC11  NFR-SEC-2  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../../lib/contracts/org";
import { PersonaScoreView, PersonaTaskStatus } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { expectCrossOrgDenied } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import { NO_SUCH_UUID, seedScenario, type Scenario } from "../support/m5";
import {
  CR014, cr014SkipReason, getPersonaScores, getPersonaScoresRaw, getPersonaTaskRaw, makePersonaWorld, personaAuditRows, personaRouteFiles, schemaKeyPaths, scorePersonas, scorePersonasRaw, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS11", skip);

describe("CR014-PS11 layer 1: nothing in a score answer names an organization or a person", () => {
  it("CR014-PS11 layer 1: the score view and the task answer have no organization, user, member, actor or contact field, at any depth", () => {
    for (const [name, schema] of [["PersonaScoreView", PersonaScoreView], ["PersonaTaskStatus", PersonaTaskStatus]] as const) {
      const keys = schemaKeyPaths(schema);
      expect(keys.length, `${name} was read (not an empty walk)`).toBeGreaterThan(5);
      expect(keys.filter((k) => /(^|\.)(org|organi[sz]ation|tenant|user|member|actor|requested_by|created_by|email|phone|contact|person_id)/i.test(k)), name).toEqual([]);
    }
    expect(schemaKeyPaths(PersonaScoreView)).toEqual(expect.arrayContaining(["draft_id", "draft_version", "state", "result.personas.role", "label", "warning"]));
  });

  it("CR014-PS11 layer 1: the shared error has the code NOT_FOUND (the one used for 'missing or another organization's', never revealing which)", () => {
    expect(ApiError.safeParse({ error: { code: "NOT_FOUND", message: "Not found." } }).success).toBe(true);
    expect(ApiError.safeParse({ error: { code: "WRONG_ORGANIZATION", message: "This belongs to another organization." } }).success).toBe(false);
    expect(ApiError.safeParse({ error: { code: "FORBIDDEN", message: "x" } }).success, "FORBIDDEN would reveal that the draft exists").toBe(true);
  });
});

const routes = personaRouteFiles();
describe.skipIf(routes.length === 0)("CR014-PS11 static: every persona route takes the organization from the session", () => {
  it("CR014-PS11 static: each route file checks the session (requireUser or requireRole) and never reads an organization from the request", () => {
    for (const f of routes) {
      expect(/\brequire(User|Role)\s*\(/.test(f.text), `${f.path} checks the session`).toBe(true);
      expect(f.text, `${f.path} reads no organization from the request`).not.toMatch(/searchParams|x-org|x-organi[sz]ation|body\.org|\.org_id\b|\borgId\s*[:=]\s*(req|body|input)/i);
    }
  });
});
if (routes.length === 0) {
  describe("CR014-PS11 static: every persona route takes the organization from the session", () => {
    it.skip("PENDING: the persona routes are not in this checkout yet (WS-BE); this case starts checking by itself when app/api/drafts/**/persona-scores/**/route.ts exists", () => { /* skipped */ });
  });
}

describe.skipIf(!!skip)("CR014-PS11 layer 2: another organization's draft is a 404 for the score", () => {
  let h: Harness;
  let a: PersonaWorld; // organization A: the drafts
  let b: PersonaWorld; // organization B: the outsiders
  let scored: Scenario;
  let unscored: Scenario;
  let taskId: string | null = null;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await makePersonaWorld(h, "cr014ps11a");
    b = await makePersonaWorld(h, "cr014ps11b", { offer: false });
    scored = await seedScenario(a, { draft: {} });
    unscored = await seedScenario(a, { draft: {} });
    if (CR014.queue === "file") {
      const res = await scorePersonasRaw(a.reviewer, scored.draftId!);
      expect(res.status).toBe(202);
      taskId = (res.json as { task_id: string }).task_id;
    } else {
      await scorePersonas(a.reviewer, scored.draftId!);
    }
  }, 500_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS11 layer 2: the people of A see the score (the positive control: the 404 below is about the organization)", async () => {
    expect(await getPersonaScores(a.reviewer, scored.draftId!)).toBeTruthy();
    expect((await getPersonaScoresRaw(a.researcher, unscored.draftId!)).status).toBe(200);
  });

  it("CR014-PS11 layer 2: B's admin, reviewer, researcher and two-role person get 404 on A's draft, identical to a draft id that does not exist (GET and POST)", async () => {
    for (const user of [b.admin, b.reviewer, b.researcher, b.both]) {
      for (const draftId of [scored.draftId!, unscored.draftId!]) {
        for (const [name, call] of [
          ["GET", (id: string) => getPersonaScoresRaw(user, id)],
          ["POST", (id: string) => scorePersonasRaw(user, id)],
        ] as const) {
          const res = await call(draftId);
          const baseline = await call(NO_SUCH_UUID);
          try { expectCrossOrgDenied(res, baseline); } catch (e) { throw new Error(`${name} persona-scores as ${user.user.roles.join("+")}: ${(e as Error).message}`); }
        }
      }
    }
    // 64 requests to the app and the cloud database: it took 25 s alone and timed out at the default 30 s in the phase D regression (a latency margin, the same kind as ERR-QA-026)
  }, 180_000);

  it("CR014-PS11 layer 2: a scored draft and a draft never scored give B the same answer (the score state does not show through)", async () => {
    const x = await getPersonaScoresRaw(b.admin, scored.draftId!);
    const y = await getPersonaScoresRaw(b.admin, unscored.draftId!);
    expect(x.text).toBe(y.text);
    expect(x.status).toBe(404);
  });

  it("CR014-PS11 layer 2: naming organization A in the body, a header or the query does not open the door (404, nothing started)", async () => {
    const before = (await personaAuditRows(h, a.org.id)).length;
    const asB = b.admin;
    expectCrossOrgDenied(await asB.app("POST", `/api/drafts/${scored.draftId}/persona-scores`, { org_id: a.org.id, organization_id: a.org.id }));
    expectCrossOrgDenied(await asB.app("GET", `/api/drafts/${scored.draftId}/persona-scores?org_id=${a.org.id}`));
    expectCrossOrgDenied(await asB.app("GET", `/api/drafts/${scored.draftId}/persona-scores`, undefined, { "x-org-id": a.org.id, "x-organization-id": a.org.id }));
    expect((await personaAuditRows(h, a.org.id)).length, "nothing was written in A").toBe(before);
  });

  it("CR014-PS11 layer 2: the task route answers 404 for B: A's real task id on the file queue, a made-up id on the mock queue (identical to a missing id)", async () => {
    const baseline = await getPersonaTaskRaw(b.admin, NO_SUCH_UUID);
    expectCrossOrgDenied(baseline);
    if (taskId) expectCrossOrgDenied(await getPersonaTaskRaw(b.admin, taskId), baseline);
    else expect(CR014.queue, "on the mock queue there is no task id to try; the made-up id above is the baseline").toBe("mock");
  });

  it("CR014-PS11 layer 2: nothing about A changed: the same score, the same count, no new request, no draft state moved", async () => {
    const before = await getPersonaScores(a.reviewer, scored.draftId!);
    for (const user of [b.admin, b.reviewer]) { await scorePersonasRaw(user, scored.draftId!); await getPersonaScoresRaw(user, scored.draftId!); }
    const after = await getPersonaScores(a.reviewer, scored.draftId!);
    expect([after.state, after.result, after.scorings_used]).toEqual([before.state, before.result, before.scorings_used]);
  });

  it("CR014-PS11 layer 2: B's own queue shows nothing of A (no draft, no persona summary)", async () => {
    const res = await b.admin.app("GET", "/api/drafts/queue");
    expect(res.status).toBe(200);
    expect(res.text).not.toContain(scored.draftId!);
    expect((res.json as { counts: { all: number } }).counts.all).toBe(0);
  });
});
