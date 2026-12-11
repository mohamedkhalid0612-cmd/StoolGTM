/**
 * CR014-PS16: Scoring never changes a draft state, never sends and never rejects (no path to SENT). Plan: PS-AC16
 * (project-docs/cr014-persona-scoring.md section 8, case 16). Design P1 (advisory only) and M5 decision 13 (nothing is sent, SENT is unreachable).
 *
 * Layer 1 (always runs, offline): the draft state machine has no way into SENT and CR-014 added no draft state; the three persona audit actions are not "sent";
 * (static, over the persona sources that exist now) nothing in them puts a draft into SENT, writes to the drafts table, calls a draft action (approve, reject,
 * revoke, copy, export, void, edit) or uses a tool or a mail library; no API route in the project could send or approve in bulk; and (static, pending
 * until the routes exist) the persona routes export only GET and POST, on exactly the two paths of the design.
 * Layer 2 (live, route and database): skipped until CR014_READY=1. After a scoring the draft row is the same row, column for column, on a DRAFT_READY draft
 * and on an APPROVED one; the M5 audit rows are the same; the draft is still in the queue with Approve available; no draft is SENT and no audit action says
 * "sent"; Approve works right after a scoring. With a controllable AI: a LOW score does not reject, void or edit the draft, and a HIGH score does not approve it.
 *
 * Test name -> requirement
 *   "CR014-PS16 layer 1: ..."   PS-AC16  P1  (contract)
 *   "CR014-PS16 static: ..."    PS-AC16  P1  (source files and routes)
 *   "CR014-PS16 layer 2: ..."   PS-AC16  P1  (route and database)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS, M5_AUDIT_ACTIONS } from "../../lib/contracts/draft";
import { PERSONA_AUDIT_ACTIONS } from "../../lib/contracts/persona-score";
import { DraftState, PersonaScoreState } from "../../lib/contracts/status";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, bulkRouteProblems, dbDraftById, exportedMethods, getDraft, getQueue, listApiRouteFiles, listApiRoutes, seedScenario, sendRouteProblems, sentAssignmentProblems, sentTransitionProblems,
  toolsProblems, type DbDraft, type Scenario,
} from "../support/m5";
import {
  CR014, cr014SkipReason, makePersonaWorld, personaAuditRows, personaSourceFiles, personaWritesDraftProblems, saysSent, scorePersonas, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS16", skip);

describe("CR014-PS16 layer 1: nothing in the contract leads to a sent message or a moved draft", () => {
  it("CR014-PS16 layer 1: no draft state can move to SENT, and SENT itself leads nowhere", () => {
    expect(sentTransitionProblems(DRAFT_TRANSITIONS)).toEqual([]);
    expect(DRAFT_TRANSITIONS.SENT).toEqual([]);
  });

  it("CR014-PS16 layer 1: CR-014 added no draft state: no draft state is about a score, and the score states are a separate list", () => {
    expect(DraftState.options.filter((s) => /PERSONA|SCORE/i.test(s))).toEqual([]);
    expect(DraftState.options.filter((s) => (PersonaScoreState.options as readonly string[]).includes(s))).toEqual([]);
    expect(Object.keys(DRAFT_TRANSITIONS).sort()).toEqual([...DraftState.options].sort());
  });

  it("CR014-PS16 layer 1: the persona audit actions say requested, ready or failed: none says sent, none is an M5 draft action", () => {
    for (const a of PERSONA_AUDIT_ACTIONS) {
      expect(saysSent(a), a).toBe(false);
      expect(M5_AUDIT_ACTIONS as readonly string[]).not.toContain(a);
    }
  });

  it("CR014-PS16 layer 1: the checkers below catch what they are meant to (a put into SENT, a draft write, a draft action, a tool, a route that sends)", () => {
    expect(sentTransitionProblems({ ...DRAFT_TRANSITIONS, APPROVED: [...DRAFT_TRANSITIONS.APPROVED, "SENT"] }).length).toBe(1);
    expect(sentAssignmentProblems([{ path: "lib/server/persona-x.ts", text: "await setState(id, { state: 'SENT' });\n" }]).length).toBe(1);
    expect(personaWritesDraftProblems([{ path: "lib/server/persona-x.ts", text: "await db.from('drafts').update({ state: 'REJECTED' }).eq('id', id);\n" }]).length).toBeGreaterThan(0);
    expect(personaWritesDraftProblems([{ path: "lib/server/persona-y.ts", text: "await approveDraft(ctx, id);\n" }]).length).toBeGreaterThan(0);
    expect(toolsProblems("const req = { model, tools: [{ name: 'send_email' }] };").length).toBeGreaterThan(0);
    expect(sendRouteProblems(["/api/drafts/[id]/send"]).length).toBe(1);
    expect(bulkRouteProblems(["/api/drafts/approve-all"]).length).toBeGreaterThan(0);
    expect(sentAssignmentProblems([{ path: "lib/server/persona-ok.ts", text: "// the draft is never SENT\nconst a = 'READY';\n" }])).toEqual([]);
    expect(personaWritesDraftProblems([{ path: "lib/server/persona-ok.ts", text: "const { data } = await db.from('drafts').select('id, state').eq('id', id);\nawait db.from('draft_persona_scores').insert(row);\n" }])).toEqual([]);
  });
});

describe("CR014-PS16 static: the code that exists now", () => {
  const files = personaSourceFiles();

  it("CR014-PS16 static: the persona sources never put a draft into SENT, never write to the drafts table, never call a draft action and give the AI no tools", () => {
    expect(files.length, "the seam stand-in at least").toBeGreaterThan(0);
    expect(sentAssignmentProblems(files)).toEqual([]);
    expect(personaWritesDraftProblems(files)).toEqual([]);
    for (const f of files) expect(toolsProblems(f.text), f.path).toEqual([]);
  });

  it("CR014-PS16 static: no API route of the project could send a message, and none approves in bulk or by itself", () => {
    const routes = listApiRoutes();
    expect(routes.length).toBeGreaterThan(20);
    expect(sendRouteProblems(routes)).toEqual([]);
    expect(bulkRouteProblems(routes)).toEqual([]);
  });

  const personaRoutes = listApiRouteFiles().filter((r) => /persona/i.test(r.route));
  it.skipIf(personaRoutes.length === 0)("CR014-PS16 static: the persona routes are exactly the two of the design and export only GET and POST (never PUT, PATCH or DELETE)", () => {
    expect(personaRoutes.map((r) => r.route).sort()).toEqual(["/api/drafts/[id]/persona-scores", "/api/drafts/persona-scores/[taskId]"]);
    for (const r of personaRoutes) {
      const want = r.route === "/api/drafts/[id]/persona-scores" ? ["GET", "POST"] : ["GET"];
      expect(exportedMethods(r.text), r.route).toEqual(want);
    }
  });
  if (personaRoutes.length === 0) {
    it.skip("PENDING: the persona routes are not in this checkout yet (WS-BE); the method check starts by itself when app/api/drafts/**/persona-scores/**/route.ts exists", () => { /* skipped */ });
  }
});

describe.skipIf(!!skip)("CR014-PS16 layer 2: scoring leaves the draft, the audit and the queue as they were", () => {
  let h: Harness;
  let w: PersonaWorld;
  let ready: Scenario;
  let approved: Scenario;
  let low: Scenario | null = null;
  let high: Scenario | null = null;

  const m5Rows = async (): Promise<unknown[]> =>
    (await personaAuditRows(h, w.org.id)).filter((r) => !(PERSONA_AUDIT_ACTIONS as readonly string[]).includes(r.action));

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps16");
    ready = await seedScenario(w, { draft: {} });
    approved = await seedScenario(w, { draft: {} });
    expect((await approve(w.reviewer, approved.draftId!)).state).toBe("APPROVED");
    if (CR014.domain.low) low = await seedScenario(w, { draft: {}, domain: CR014.domain.low });
    if (CR014.domain.high) high = await seedScenario(w, { draft: {}, domain: CR014.domain.high });
  }, 500_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS16 layer 2: after a scoring a DRAFT_READY draft is the same row, column for column (state, version, text, evidence, approval, times)", async () => {
    const before: DbDraft = await dbDraftById(h, w.org.id, ready.draftId!);
    const auditBefore = await m5Rows();
    expect((await scorePersonas(w.reviewer, ready.draftId!)).view.state).toBe("READY");
    expect(await dbDraftById(h, w.org.id, ready.draftId!)).toEqual(before);
    expect(before.state).toBe("DRAFT_READY");
    expect(await m5Rows(), "no M5 audit row was added (no approve, reject, void, export or role denial)").toEqual(auditBefore);
  });

  it("CR014-PS16 layer 2: after a scoring an APPROVED draft is still APPROVED, with the same approver and the same approval time", async () => {
    const before: DbDraft = await dbDraftById(h, w.org.id, approved.draftId!);
    expect(before.state).toBe("APPROVED");
    expect(before.approved_by).toBeTruthy();
    expect((await scorePersonas(w.reviewer, approved.draftId!)).view.state).toBe("READY");
    expect(await dbDraftById(h, w.org.id, approved.draftId!)).toEqual(before);
    expect((await getDraft(w.reviewer, approved.draftId!)).state).toBe("APPROVED");
  });

  it("CR014-PS16 layer 2: a scored draft is still in the queue and Approve is still available for it", async () => {
    const queue = await getQueue(w.reviewer);
    const item = queue.items.find((i) => i.id === ready.draftId);
    expect(item, "the draft is in the queue").toBeTruthy();
    expect(item!.state).toBe("DRAFT_READY");
    expect((await getDraft(w.reviewer, ready.draftId!)).can.approve, "Approve is available").toBe(true);
  });

  it("CR014-PS16 layer 2: no draft of the organization is SENT, and no audit action of the organization says a message was sent", async () => {
    expect(await h.readAdmin<{ id: string }>("drafts", `select=id&org_id=eq.${w.org.id}&state=eq.SENT`), "no draft is SENT").toEqual([]);
    const actions = await h.readAdmin<{ action: string }>("audit_events", `select=action&org_id=eq.${w.org.id}`);
    expect(actions.length).toBeGreaterThan(3);
    expect(actions.map((a) => a.action).filter(saysSent), "an audit action that says sent").toEqual([]);
  });

  it("CR014-PS16 layer 2: a person can approve a draft right after it was scored (the score is not a gate)", async () => {
    const s = await seedScenario(w, { draft: {} });
    await scorePersonas(w.reviewer, s.draftId!);
    expect((await approve(w.reviewer, s.draftId!)).state).toBe("APPROVED");
  });

  it.skipIf(!CR014.domain.low)("CR014-PS16 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_LOW): a LOW score does not reject, void, edit or move the draft", async () => {
    const before = await dbDraftById(h, w.org.id, low!.draftId!);
    const { view } = await scorePersonas(w.reviewer, low!.draftId!);
    expect(view.result?.band).toBe("LOW");
    const after = await dbDraftById(h, w.org.id, low!.draftId!);
    expect(after).toEqual(before);
    expect(after.state).toBe("DRAFT_READY");
    expect(after.rejection_reason ?? null).toBeNull();
    expect((await getDraft(w.reviewer, low!.draftId!)).can.approve, "Approve stays available on a LOW draft").toBe(true);
  });

  it.skipIf(!CR014.domain.high)("CR014-PS16 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_HIGH): a HIGH score does not approve the draft; a person still has to", async () => {
    const before = await dbDraftById(h, w.org.id, high!.draftId!);
    const { view } = await scorePersonas(w.reviewer, high!.draftId!);
    expect(view.result?.band).toBe("HIGH");
    const after = await dbDraftById(h, w.org.id, high!.draftId!);
    expect(after).toEqual(before);
    expect(after.state).toBe("DRAFT_READY");
    expect(after.approved_by ?? null).toBeNull();
    expect((await approve(w.reviewer, high!.draftId!)).state, "the person's own approval is what moves it").toBe("APPROVED");
  });
});
