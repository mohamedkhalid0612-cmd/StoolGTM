/**
 * M5-AC29: Nothing can be sent (US13, F1 off, PRD P1 and P7). PRD v2.2 §13.10.   Plan: T-M5-A29.   Requirements: FR-APR-4, FR-DRF-6.
 * No route or tool can send: the draft job has no tools, no send route exists, no state machine transition leads to SENT, and no screen has a
 * Send button. The only way a draft leaves the product is a copy or a CSV, made by a person.
 *
 * Layers:
 *   STATIC, runs now: no send-like route or page path anywhere in app/, no transition to SENT, no source line that puts a draft into SENT, no mail
 *     library (route and source scans; the scans themselves are proved against bad input in the self-test, QA-SELF-44).
 *   STATIC, pending until the files exist: the draft AI sources have no tools; no approval screen has a Send button.
 *   LIVE (skipped until M5_READY=1): send paths answer 404 or 405; after approve, copy and export no draft is in a SENT state and no audit row says
 *     a message was sent.
 * Complements M5-AC67.test.ts (bulk and automatic approval and the method scan).
 *
 * Test name -> requirement / test ID
 *   "M5-AC29 static: ..."    AC29  FR-APR-4  (route scan)
 *   "M5-AC29 live: ..."      AC29
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS, M5_AUDIT_ACTIONS } from "../../lib/contracts/draft";
import { DraftState } from "../../lib/contracts/status";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  REPO_ROOT, approve, copyDraft, dbDraftsOf, draftSourceFiles, exportRaw, listApiRoutes, m5SkipReason, makeM5World, seedScenario, sendRouteProblems, sentAssignmentProblems, sentTransitionProblems,
  toolsProblems, walkFiles, type M5World, type Scenario,
} from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("M5-AC29", skip);

/** An audit action that says a message left the product: a whole word SENT, SEND, SENDING or EMAILED (CONSENT contains the letters but is not one). */
const saysSent = (action: string): boolean => action.toUpperCase().split(/[^A-Z]+/).some((w) => ["SENT", "SEND", "SENDING", "EMAILED", "MAILED"].includes(w));

const pagePaths = (): string[] =>
  walkFiles(path.join(REPO_ROOT, "app"), (f) => /[\\/]page\.tsx$/.test(f)).map((f) => `/${path.relative(path.join(REPO_ROOT, "app"), f).split(path.sep).join("/").replace(/\/page\.tsx$/, "")}`.replace(/\/\([^)]+\)/g, ""));

describe("M5-AC29 static: there is no way to send", () => {
  it("M5-AC29 static: no API route and no page of the app has a send-like path", () => {
    expect(sendRouteProblems(listApiRoutes())).toEqual([]);
    expect(sendRouteProblems(pagePaths())).toEqual([]);
  });

  it("M5-AC29 static: no draft state transition leads to SENT, and no source line puts a draft into SENT", () => {
    expect(sentTransitionProblems(DRAFT_TRANSITIONS)).toEqual([]);
    expect(sentAssignmentProblems(draftSourceFiles())).toEqual([]);
    const reachable = new Set(Object.values(DRAFT_TRANSITIONS).flat());
    expect(reachable.has("SENT"), "SENT exists as a state (P1 only) but nothing reaches it").toBe(false);
    expect(DraftState.options).toContain("SENT");
  });

  it("M5-AC29 static: no audit action of M5 says a message was sent", () => {
    expect((M5_AUDIT_ACTIONS as readonly string[]).filter(saysSent), "no action says a message was sent (CONSENT_* is not SENT)").toEqual([]);
    expect(["DRAFT_SENT", "EMAIL_SENT", "MESSAGE_SENT", "SEND_ATTEMPTED"].filter(saysSent), "the matcher itself finds what it must").toHaveLength(4);
    expect(["CONSENT_GATE_SHOWN", "CONSENT_MISSING", "DRAFT_EXPORTED"].filter(saysSent), "and passes the words that only contain the letters").toEqual([]);
  });
});

const draftAi = draftSourceFiles().filter((f) => /^lib\/ai\/draft/i.test(f.path));
describe.skipIf(draftAi.length === 0)("M5-AC29 static: the draft job has no tools (PRD 7.7)", () => {
  it("M5-AC29 static: no tools list, no tool call setting, no mail library in the draft AI sources", () => {
    for (const f of draftAi) expect(toolsProblems(f.text), f.path).toEqual([]);
  });
});
if (draftAi.length === 0) {
  describe("M5-AC29 static: the draft job has no tools (PRD 7.7)", () => {
    it.skip("PENDING: lib/ai/draft*.ts is not in this checkout yet (WS-AI)", () => { /* skipped */ });
  });
}

const screenFiles = ["components/approvals", "app/(ui)/approvals"].map((r) => path.join(REPO_ROOT, r)).filter((r) => existsSync(r)).flatMap((r) => walkFiles(r, (f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f)));
describe.skipIf(screenFiles.length === 0)("M5-AC29 static: no approval screen has a Send button", () => {
  it("M5-AC29 static: no button or link is labelled Send, Send now, Send email or Schedule", () => {
    const bad: string[] = [];
    for (const file of screenFiles) {
      const text = readFileSync(file, "utf8");
      if (/>\s*(Send|Send now|Send email|Send message|Schedule( send)?)\s*</.test(text) || /(label|title|aria-label)\s*[=:]\s*["'](Send|Send now|Send email|Send message|Schedule( send)?)["']/.test(text)) bad.push(path.relative(REPO_ROOT, file));
    }
    expect(bad).toEqual([]);
  });
});
if (screenFiles.length === 0) {
  describe("M5-AC29 static: no approval screen has a Send button", () => {
    it.skip("PENDING: the approval screens are not in this checkout yet (WS-FE)", () => { /* skipped */ });
  });
}

describe.skipIf(!!skip)("M5-AC29 live: nothing is sent", () => {
  let h: Harness;
  let w: M5World;
  let s: Scenario;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac29");
    s = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC29 live: send paths do not exist (404 or 405) for an admin", async () => {
    for (const p of ["/api/send", "/api/email/send", "/api/emails", `/api/drafts/${s.draftId}/send`, `/api/drafts/${s.draftId}/email`, `/api/companies/${s.companyId}/send`, "/api/outreach", "/api/messages/send"]) {
      for (const method of ["POST", "PUT"] as const) {
        const res = await w.admin.app(method, p, { draft_id: s.draftId, to: "someone@example.com" });
        expect([404, 405], `${method} ${p}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toContain(res.status);
      }
    }
  });

  it("M5-AC29 live: after approve, copy and export no draft is in a SENT state and no audit row says a message was sent", async () => {
    expect((await approve(w.reviewer, s.draftId!)).state).toBe("APPROVED");
    expect((await copyDraft(w.reviewer, s.draftId!, "email")).draft.state).toBe("EXPORTED");
    expect((await exportRaw(w.reviewer, [s.draftId])).status).toBe(200);
    expect((await dbDraftsOf(h, w.org.id, s.companyId)).map((d) => d.state)).not.toContain("SENT");
    const actions = await h.readAdmin<{ action: string }>("audit_events", `select=action&org_id=eq.${w.org.id}`);
    expect(actions.map((r) => r.action).filter(saysSent)).toEqual([]);
    expect((await h.readAdmin<{ state: string }>("drafts", `select=state&org_id=eq.${w.org.id}&state=eq.SENT`))).toEqual([]);
  });
});
