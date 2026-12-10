/**
 * M5-AC28: A German company needs a consent confirmation before approval (US12, F5, R13). PRD v2.2 §13.10.   Plan: T-M5-A05.   Requirements: FR-APR-2, R13.
 * Given S16 (mock fixture falke.example, country DE): Approve is disabled until the consent box is ticked (screen); the API refuses without
 * `consent_confirmed` (409); CONSENT_GATE_SHOWN is written when the draft is opened and CONSENT_MISSING when an approval is refused.
 *
 * Two halves:
 *   API (live, skipped until M5_READY=1): the S16 draft is written by the mock for a German company and the gate holds on it. The exhaustive gate
 *     cases (exact message, stored confirmer and time, GB and FR never asked, bad input) are in M5-AC69.test.ts.
 *   SCREEN (static, pending until WS-FE merges): the approval screen files hold the consent text and bind the Approve button to the box. This is a
 *     PRESENCE check of the code, not a click test: the click test is the coordinator's browser check at integration (README, "M5 screens").
 *
 * Test name -> requirement / test ID
 *   "M5-AC28: the S16 draft ..."                       AC28  F5  (mock draft for a German company)
 *   "M5-AC28: CONSENT_GATE_SHOWN ..."                  AC28  (log)
 *   "M5-AC28: approving without consent ..."           AC28  R13  CONSENT_MISSING
 *   "M5-AC28 screen: ..."                              AC28  (UI half, static presence check)
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CONSENT_TEXT } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  M5, REPO_ROOT, approveRaw, countAction, dbDraftById, expectPlainError, generateDraft, getDraft, m5AuditRows, m5SkipReason, makeM5World, rowsFor, seedScenario, walkFiles, type M5World, type Scenario,
} from "../support/m5";
import type { DraftView } from "../../lib/contracts/draft";

const skip = m5SkipReason(true);
announceSkip("M5-AC28", skip);

describe.skipIf(!!skip)("M5-AC28: the consent gate on the S16 draft (API)", () => {
  let h: Harness;
  let w: M5World;
  let s: Scenario;
  let view: DraftView;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac28");
    s = await seedScenario(w, { domain: M5.german, name: "Falke Logistik GmbH", country: "DE" });
    view = await generateDraft(w.researcher, s.companyId);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC28: the S16 draft is written for a German company and waits with the consent requirement shown", async () => {
    expect(view.country).toBe("DE");
    expect(view.state, "a draft of a German company is checked like any other").toBe("DRAFT_READY");
    expect(view.consent_required).toBe(true);
    expect(view.consent_confirmed).toBe(false);
    expect(view.warnings).toContain("DE_CONSENT_REQUIRED");
  });

  it("M5-AC28: CONSENT_GATE_SHOWN is written when the German draft is opened", async () => {
    await getDraft(w.reviewer, view.id);
    expect(rowsFor(await m5AuditRows(h, w.org.id), "CONSENT_GATE_SHOWN", view.id).length).toBeGreaterThanOrEqual(1);
  });

  it("M5-AC28: approving without consent_confirmed is refused (409, the plain message), CONSENT_MISSING is written and the draft is unchanged", async () => {
    const res = await approveRaw(w.reviewer, view.id, {});
    expectPlainError(res, 409, "CONFLICT");
    expect((JSON.parse(res.text) as { error: { message: string } }).error.message).toBe(M5.consentMessage);
    expect((await dbDraftById(h, w.org.id, view.id)).state).toBe("DRAFT_READY");
    expect(countAction(await m5AuditRows(h, w.org.id), "CONSENT_MISSING")).toBe(1);
  });

  it("M5-AC28: with the box ticked (consent_confirmed: true) the approval goes through", async () => {
    const res = await approveRaw(w.reviewer, view.id, { consent_confirmed: true });
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect((await dbDraftById(h, w.org.id, view.id)).state).toBe("APPROVED");
  });
});

// ---- screen half: a presence check of the approval screen code (pending until WS-FE merges) ----
const screenFiles = (): { file: string; text: string }[] => {
  const roots = ["components/approvals", "app/(ui)/approvals"].map((r) => path.join(REPO_ROOT, r)).filter((r) => existsSync(r));
  return roots.flatMap((r) => walkFiles(r, (f) => /\.(tsx|ts)$/.test(f) && !/\.test\.tsx?$/.test(f))).map((file) => ({ file: path.relative(REPO_ROOT, file).split(path.sep).join("/"), text: readFileSync(file, "utf8") }));
};
const screens = screenFiles();

describe.skipIf(screens.length === 0)("M5-AC28 screen: the approval screen binds Approve to the consent box (code presence)", () => {
  it("M5-AC28 screen: the consent text of the contract is shown on the screen, not a copy of it", () => {
    expect(DRAFT_CONSENT_TEXT.length).toBeGreaterThan(20);
    expect(screens.some((f) => /DRAFT_CONSENT_TEXT/.test(f.text) || f.text.includes(DRAFT_CONSENT_TEXT)), "a screen file uses DRAFT_CONSENT_TEXT").toBe(true);
  });

  it("M5-AC28 screen: a checkbox for the consent exists, and the Approve button is disabled while it is not ticked", () => {
    const consentFiles = screens.filter((f) => /consent/i.test(f.text));
    expect(consentFiles.length, "a file that handles consent").toBeGreaterThan(0);
    expect(consentFiles.some((f) => /type=["']checkbox["']|<Checkbox|role=["']checkbox["']/.test(f.text)), "a checkbox").toBe(true);
    // Approve is bound to the consent box either by a `disabled={... consent ...}` on the button, or (as the approval screen does) by passing the ticked state
    // into the gate that switches the button off: `approveGate(view, roles, consent, ...)` and `disabled = !gates.approve.allowed`. The gate itself is
    // unit-tested in lib/ui/approvals.test.ts.
    expect(
      consentFiles.some((f) => /disabled\s*=\s*\{[^}]*(consent|confirmed|ticked|checked)/i.test(f.text) || /approveGate\([^)]*(consent|ticked|checked)/i.test(f.text)),
      "Approve disabled until ticked",
    ).toBe(true);
  });

  it("M5-AC28 screen: the consent value is sent as consent_confirmed in the approve call", () => {
    expect(screens.some((f) => /consent_confirmed/.test(f.text)), "the call carries consent_confirmed").toBe(true);
  });
});
if (screens.length === 0) {
  describe("M5-AC28 screen: the approval screen binds Approve to the consent box (code presence)", () => {
    it.skip("PENDING: the approval screens (components/approvals, app/(ui)/approvals) are not in this checkout yet (WS-FE); the click test is done at integration", () => { /* skipped */ });
  });
}
