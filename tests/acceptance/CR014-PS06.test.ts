/**
 * CR014-PS06: ADVISORY. Approve, Edit, Reject, Copy and Export work when the score is missing, pending, failed or Low. Plan: PS-AC6
 * (project-docs/cr014-persona-scoring.md section 8, case 6). Decisions P4 (no gate on Approve) and P6 (a pending or failed score leaves the draft alone).
 *
 * Layer 1 (always runs, offline): nothing in the contract ties an action to the score. No action input has a score field; the draft views and the queue
 * rows parse with every persona state and with a Low band while `can.approve` stays true; scoring has no draft state and no transition; the code that
 * approves, rejects, revokes, copies and exports (routes and service functions) and the screen lines that switch a button off never mention the persona
 * score (static scans over the files that exist now).
 * Layer 2 (live, route level): skipped until CR014_READY=1. For each condition of the score the real routes are driven: Approve, Copy, Export, Edit and Reject.
 *   never scored   always runs
 *   scoring Low    NEEDS CONTROLLABLE AI (CR014_DOMAIN_LOW)
 *   scoring failed NEEDS CONTROLLABLE AI (CR014_DOMAIN_INVALID)
 *   pending        NEEDS THE FILE QUEUE (CR014_QUEUE=file) with nobody answering the task: on the mock queue a scoring ends before the answer comes back
 * One organization holds a company only once, so the controllable domains are used as sub-domains (a.<domain>, e.<domain>, r.<domain>).
 *
 * Test name -> requirement
 *   "CR014-PS06 layer 1: ..."   PS-AC6  P4, P6  (contract and static)
 *   "CR014-PS06 layer 2: ..."   PS-AC6  P4, P6  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ApproveDraftInput, CopyDraftInput, DraftPermissions, DraftQueueItem, DraftView, EditDraftInput, ExportDraftsInput, RejectDraftInput, RevokeDraftInput, DRAFT_TRANSITIONS,
} from "../../lib/contracts/draft";
import { PersonaScorePending } from "../../lib/contracts/persona-score";
import { DraftState, PersonaScoreState } from "../../lib/contracts/status";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { CLEAN_SUBJECT, editedSegments } from "../fixtures/drafts";
import {
  approve, copyDraft, csvOf, dbDraftById, editDraft, exportRaw, getDraft, m5AuditRows, rejectDraft, rowsFor, seedScenario, type Scenario,
} from "../support/m5";
import {
  CR014, NOW, SOME_UUID, cr014SkipReason, functionBody, getPersonaScores, makePersonaWorld, readRepo, schemaKeyPaths, scorePersonas, scorePersonasRaw, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS06", skip);

const draftViewWith = (persona: unknown): unknown => ({
  id: SOME_UUID, company_id: SOME_UUID, company_name: "Acme Ltd", domain: "acme.example", country: "GB", version: 1, state: "DRAFT_READY", subject: "A note about your Leeds site",
  segments: [{ type: "statement", text: "Congratulations on the new Leeds warehouse.", fact_ids: ["f1"], evidence: [] }], footer: "A reminder.", validation: { passed: true, failures: [] }, warnings: [],
  consent_required: false, consent_confirmed: false, requested_by_you: false, approved_at: null, rejection_reason: null,
  can: { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false }, ...(persona === undefined ? {} : { persona }), created_at: NOW,
});
const queueItemWith = (persona: unknown): unknown => ({
  id: SOME_UUID, company_id: SOME_UUID, company_name: "Acme Ltd", domain: "acme.example", country: "GB", version: 1, state: "DRAFT_READY", score: null, flags: [], ...(persona === undefined ? {} : { persona }), waiting_since: NOW,
});
const PERSONA_STATES: [string, unknown][] = [
  ["no persona field (an answer written before CR-014)", undefined],
  ["persona null", null],
  ["never scored", { state: "NOT_SCORED", band: null, overall: null }],
  ["pending", { state: "PENDING", band: null, overall: null }],
  ["failed", { state: "FAILED", band: null, overall: null }],
  ["ready, High", { state: "READY", band: "HIGH", overall: 88 }],
  ["ready, Medium", { state: "READY", band: "MEDIUM", overall: 63 }],
  ["ready, Low", { state: "READY", band: "LOW", overall: 25 }],
];

describe("CR014-PS06 layer 1: nothing in the contract ties an action to the score", () => {
  it("CR014-PS06 layer 1: no action takes a score, a band or a confirmation of the score as input (Approve needs nothing but the Germany consent)", () => {
    const inputs = { ApproveDraftInput, RejectDraftInput, RevokeDraftInput, EditDraftInput, CopyDraftInput, ExportDraftsInput };
    for (const [name, schema] of Object.entries(inputs)) expect(schemaKeyPaths(schema).filter((k) => /persona|score|band|confidence|overall|reader|warning|acknowledg/i.test(k)), name).toEqual([]);
    expect(schemaKeyPaths(ApproveDraftInput)).toEqual(["consent_confirmed"]);
    expect(ApproveDraftInput.safeParse({}).success, "Approve works with an empty body").toBe(true);
  });

  it("CR014-PS06 layer 1: what a person may do is the same six actions, and none of them is about the score", () => {
    expect(Object.keys(DraftPermissions.shape).sort()).toEqual(["approve", "copy", "edit", "export", "reject", "revoke"]);
  });

  for (const [label, persona] of PERSONA_STATES) {
    it(`CR014-PS06 layer 1: an approval view and a queue row with persona "${label}" are valid and still say Approve is possible`, () => {
      const view = DraftView.parse(draftViewWith(persona));
      expect(view.can.approve && view.can.reject && view.can.edit).toBe(true);
      expect(DraftQueueItem.safeParse(queueItemWith(persona)).success).toBe(true);
    });
  }

  it("CR014-PS06 layer 1: scoring is not a draft state and not a transition: the two sets of states share no word and the table names no score", () => {
    expect(DraftState.options).toHaveLength(12);
    expect(DraftState.options.filter((s) => (PersonaScoreState.options as readonly string[]).includes(s))).toEqual([]);
    expect(DraftState.options.filter((s) => /PERSONA|SCORE|CONFIDENCE|BAND/.test(s))).toEqual([]);
    for (const [from, to] of Object.entries(DRAFT_TRANSITIONS)) expect([from, ...to].filter((s) => /PERSONA|SCORE|CONFIDENCE|BAND/.test(s)), from).toEqual([]);
  });

  it("CR014-PS06 layer 1: the pending answer of the scoring route is not a draft: it holds a task id and a message, no draft state", () => {
    expect(Object.keys(PersonaScorePending.shape).sort()).toEqual(["message", "status", "task_id"]);
  });

  it("CR014-PS06 layer 1 (static): the approve, reject, revoke, copy and export routes never mention the persona score", () => {
    for (const route of ["approve", "reject", "revoke", "copy"]) {
      const text = readRepo(`app/api/drafts/[id]/${route}/route.ts`);
      expect(text.length, `${route} route is in this checkout`).toBeGreaterThan(0);
      expect(text, `${route} route`).not.toMatch(/persona/i);
    }
    const exportText = readRepo("app/api/drafts/export/route.ts");
    expect(exportText.length).toBeGreaterThan(0);
    expect(exportText).not.toMatch(/persona/i);
  });

  it("CR014-PS06 layer 1 (static): the service functions that approve, reject, revoke, copy and export never read the persona score", () => {
    const source = readRepo("lib/server/draft-service.ts");
    expect(source.length).toBeGreaterThan(0);
    for (const fn of ["approveDraft", "rejectDraft", "revokeDraft", "copyDraft", "exportDrafts"]) {
      const body = functionBody(source, fn);
      expect(body.length, `${fn} is found`).toBeGreaterThan(50);
      expect(body, fn).not.toMatch(/persona/i);
    }
  });

  it("CR014-PS06 layer 1 (static): no line that switches a button off in the approval screens mentions the persona score or its band", () => {
    for (const file of ["components/approvals/DecisionPanel.tsx", "components/approvals/ApprovalView.tsx", "components/approvals/EditForm.tsx", "components/approvals/RejectDialog.tsx"]) {
      const text = readRepo(file);
      expect(text.length, file).toBeGreaterThan(0);
      const bad = text.split(/\r?\n/).map((l, i) => ({ l, i })).filter(({ l }) => /disabled|aria-disabled|\boff\(/i.test(l) && /persona|\bband\b|\boverall\b|confidence/i.test(l));
      expect(bad.map(({ l, i }) => `${file}:${i + 1}: ${l.trim().slice(0, 100)}`), file).toEqual([]);
    }
  });
});

interface Condition { key: string; label: string; enabled: boolean; needs: string; domain: string | null; expectState: string }
const CONDITIONS: Condition[] = [
  { key: "missing", label: "never scored", enabled: true, needs: "", domain: null, expectState: "NOT_SCORED" },
  { key: "low", label: "scored Low", enabled: !!CR014.domain.low, needs: "NEEDS CONTROLLABLE AI (CR014_DOMAIN_LOW): ", domain: CR014.domain.low, expectState: "READY" },
  { key: "failed", label: "scoring failed", enabled: !!CR014.domain.invalid, needs: "NEEDS CONTROLLABLE AI (CR014_DOMAIN_INVALID): ", domain: CR014.domain.invalid, expectState: "FAILED" },
  { key: "pending", label: "scoring pending", enabled: CR014.queue === "file", needs: "NEEDS THE FILE QUEUE (CR014_QUEUE=file, nobody answering): ", domain: null, expectState: "PENDING" },
];

describe.skipIf(!!skip)("CR014-PS06 layer 2: Approve, Copy, Export, Edit and Reject work whatever the score is", () => {
  let h: Harness;
  let w: PersonaWorld;
  const set: Record<string, { approve: Scenario; edit: Scenario; reject: Scenario }> = {};

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps06");
    for (const c of CONDITIONS.filter((x) => x.enabled)) {
      const make = async (tag: string): Promise<Scenario> => {
        const s = await seedScenario(w, { draft: {}, ...(c.domain ? { domain: `${tag}.${c.domain}` } : {}) });
        if (c.key === "pending") {
          const res = await scorePersonasRaw(w.reviewer, s.draftId!);
          expect(res.status, `setup: the file queue answers 202 (HTTP ${res.status}: ${res.text.slice(0, 160)})`).toBe(202);
          PersonaScorePending.parse(res.json);
        } else if (c.key !== "missing") {
          const { view } = await scorePersonas(w.reviewer, s.draftId!);
          expect(view.state, `setup: the scoring ends ${c.expectState}`).toBe(c.expectState);
        }
        return s;
      };
      set[c.key] = { approve: await make("a"), edit: await make("e"), reject: await make("r") };
    }
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  for (const c of CONDITIONS) {
    const run = (what: string, body: () => Promise<void>) => it.skipIf(!c.enabled)(`CR014-PS06 layer 2: ${c.needs}${c.label}: ${what}`, body);
    const state = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

    run("the draft is still DRAFT_READY, shows the score's state, and every decision is on offer", async () => {
      for (const s of Object.values(set[c.key])) {
        expect(await state(s.draftId!), "scoring (or no scoring) left the state alone").toBe("DRAFT_READY");
        expect((await getPersonaScores(w.reviewer, s.draftId!)).state).toBe(c.expectState);
        const can = (await getDraft(w.reviewer, s.draftId!)).can;
        expect([can.approve, can.reject, can.edit], "the reviewer may approve, reject and edit").toEqual([true, true, true]);
      }
    });

    run("Approve works with an empty body (nothing to confirm about the score) and the draft is APPROVED", async () => {
      const id = set[c.key].approve.draftId!;
      const before = await getPersonaScores(w.reviewer, id);
      const view = await approve(w.reviewer, id);
      expect(view.state).toBe("APPROVED");
      expect(await state(id)).toBe("APPROVED");
      expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", id)).toHaveLength(1);
      if (c.key !== "pending") expect((await getPersonaScores(w.reviewer, id)).result, "approving did not touch the score").toEqual(before.result);
    });

    run("Copy works (email, then LinkedIn) and the draft is EXPORTED", async () => {
      const id = set[c.key].approve.draftId!;
      expect((await copyDraft(w.reviewer, id, "email")).draft.state).toBe("EXPORTED");
      expect((await copyDraft(w.reviewer, id, "linkedin")).text.length).toBeGreaterThan(10);
      expect(await state(id)).toBe("EXPORTED");
    });

    run("Export works: a CSV with the approved draft", async () => {
      const id = set[c.key].approve.draftId!;
      const res = await exportRaw(w.reviewer, [id]);
      expect(res.status).toBe(200);
      expect(csvOf(res).length).toBeGreaterThan(50);
      expect(await state(id)).toBe("EXPORTED");
    });

    run("Edit works: version 2 is checked and ready, and the older version keeps its score", async () => {
      const s = set[c.key].edit;
      const before = await getPersonaScores(w.reviewer, s.draftId!);
      const v2 = await editDraft(w.reviewer, s.draftId!, { subject: CLEAN_SUBJECT, segments: editedSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender) });
      expect(v2.version).toBe(2);
      expect(v2.state).toBe("DRAFT_READY");
      expect(v2.validation?.passed).toBe(true);
      // M5 itself moves the older version to EDITED when a newer one is written (m5-draft-api.test.ts asserts the same); an EDITED version is still a scoreable state.
      expect(await state(s.draftId!), "the older version is superseded (EDITED), exactly as before CR-014").toBe("EDITED");
      const old = await getPersonaScores(w.reviewer, s.draftId!);
      expect([old.state, old.result, old.scorings_used]).toEqual([before.state, before.result, before.scorings_used]);
    });

    run("Reject works with a reason and the draft is REJECTED", async () => {
      const id = set[c.key].reject.draftId!;
      const view = await rejectDraft(w.reviewer, id);
      expect(view.state).toBe("REJECTED");
      expect(await state(id)).toBe("REJECTED");
      expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_REJECTED", id)).toHaveLength(1);
    });
  }
});
