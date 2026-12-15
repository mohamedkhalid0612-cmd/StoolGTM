/**
 * CR015-A03: A suppressed, existing-client or held company cannot be marked as sent (CR-015 phase A; kickoff decision 3; milestone-05b-outreach C15-A03).
 * The draft is EXPORTED (a person already copied it out), but its company is now SUPPRESSED, BLOCKED_EXISTING_CLIENT or ON_HOLD: marking it is 409 with a plain
 * reason, nothing is stored or audited, and the approval view says why. Once the company is in good standing again the same draft can be marked. An OUTCOME can still
 * be set while a hold is open (a reply can arrive then), and a hold, suppression or client record placed AFTER the message was sent is shown beside it.
 *
 * Live, route level (mock-AI production build, M5_READY=1, the CR-015 migrations applied). The hold is placed through the product's own route (POST /api/companies/[id]/hold);
 * a suppression or a client record is a status change made with the secret key in the test organization (a fixture step).
 *
 * Test name -> requirement / test ID
 *   "CR015-A03: ..."   C15-A03   FR-OUT-3, kickoff decision 3
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import { dbDraftById, expectPlainError, makeM5World, seedHold, type M5World } from "../support/m5";
import {
  companyOutreach, cr015SkipReason, dbOutreach, dbOutreachByDraft, getDraftView, listOutreach, markSent, markSentRaw, outreachAuditRows, seedExported, setCompanyStatus, setOutcome, setOutcomeRaw,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-A03", skip);

type Standing = "ON_HOLD" | "SUPPRESSED" | "BLOCKED_EXISTING_CLIENT";
const WORDS: Record<Standing, RegExp> = { ON_HOLD: /on hold/i, SUPPRESSED: /suppression list/i, BLOCKED_EXISTING_CLIENT: /existing client/i };

describe.skipIf(!!skip)("CR015-A03: a suppressed, existing-client or held company cannot be marked as sent", () => {
  let h: Harness;
  let w: M5World;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15a03", { offer: false });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  /** Put a company into a standing the way a person would: a hold through the route, the others as a status change. */
  const place = async (companyId: string, standing: Standing): Promise<void> => {
    if (standing === "ON_HOLD") await seedHold(w, companyId, "QA hold for CR015-A03");
    else await setCompanyStatus(w, companyId, standing);
  };

  for (const standing of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD"] as const) {
    it(`CR015-A03 ${standing}: marking an EXPORTED draft as sent is 409 with a plain reason; nothing is stored or audited; the approval view says why; it works again once the company is back in good standing`, async () => {
      const s = await seedExported(w);
      await place(s.companyId, standing);
      const rowsBefore = (await dbOutreach(h, w.org.id)).length;
      const auditBefore = (await outreachAuditRows(h, w.org.id)).length;
      for (const c of [w.reviewer, w.admin]) {
        const res = await markSentRaw(c, s.draftId!, { channel: "email" });
        expectPlainError(res, 409, "CONFLICT", WORDS[standing]);
        expect((res.json as { error: { message: string } }).error.message).toMatch(/cannot be marked as sent/);
      }
      expect(await dbOutreachByDraft(h, w.org.id, s.draftId!), "nothing stored").toEqual([]);
      expect((await dbOutreach(h, w.org.id)).length).toBe(rowsBefore);
      expect((await outreachAuditRows(h, w.org.id)).length, "nothing audited").toBe(auditBefore);
      expect((await dbDraftById(h, w.org.id, s.draftId!)).state, "the draft is untouched").toBe("EXPORTED");
      // the approval view says why, in a sentence, and Mark as sent is off
      const view = (await getDraftView(w.reviewer, s.draftId!)).outreach;
      expect(view?.can_mark_sent).toBe(false);
      expect(view?.blocked_reason ?? "").toMatch(WORDS[standing]);
      expect(view?.sent).toBeNull();
      // the control: the refusal is the company's standing, nothing else
      if (standing === "ON_HOLD") {
        const rel = await w.admin.app("DELETE", `/api/companies/${s.companyId}/hold`);
        expect(rel.status, `release the hold (HTTP ${rel.status}: ${rel.text.slice(0, 160)})`).toBe(200);
      } else {
        await setCompanyStatus(w, s.companyId, "RESEARCHED");
      }
      expect((await markSent(w.reviewer, s.draftId!, { channel: "email" })).company_note, "in good standing again").toBeNull();
      expect(await dbOutreachByDraft(h, w.org.id, s.draftId!)).toHaveLength(1);
    }, 300_000);
  }

  it("CR015-A03: an outcome can still be set while a hold is open (a reply can arrive then); the hold is shown beside the message and the company is not suppressed by a reply", async () => {
    const s = await seedExported(w);
    const msg = await markSent(w.reviewer, s.draftId!, { channel: "email" });
    await seedHold(w, s.companyId, "QA hold after the message was sent");
    // the hold is shown beside the message, in the list and in the company's messages
    expect((await listOutreach(w.reviewer)).items.find((i) => i.id === msg.id)?.company_note).toBe("ON_HOLD");
    expect((await companyOutreach(w.reviewer, s.companyId)).messages[0]?.company_note).toBe("ON_HOLD");
    // the outcome is allowed while the hold is open
    const replied = await setOutcome(w.reviewer, msg.id, "REPLIED");
    expect(replied).toMatchObject({ outcome: "REPLIED", company_note: "ON_HOLD" });
    expect((await setOutcome(w.admin, msg.id, "NO_REPLY")).outcome).toBe("NO_REPLY");
    expect((await dbOutreach(h, w.org.id, `&id=eq.${msg.id}`))[0]).toMatchObject({ outcome: "NO_REPLY", outcome_by: w.admin.user.id });
    // a reply does not suppress the company or release the hold
    const company = await h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${w.org.id}&id=eq.${s.companyId}`);
    expect(company[0].status).toBe("ON_HOLD");
    const holds = await h.readAdmin<{ released_at: string | null }>("holds", `select=released_at&org_id=eq.${w.org.id}&company_id=eq.${s.companyId}`);
    expect(holds.filter((x) => x.released_at === null)).toHaveLength(1);
    // a Researcher still cannot (role, not standing)
    expectApiError(await setOutcomeRaw(w.researcher, msg.id, "MEETING"), 403, "FORBIDDEN");
  }, 300_000);

  it("CR015-A03: a suppression or a client record placed AFTER the message was sent is shown beside it, read from the company record, and the outcome can still be set", async () => {
    for (const standing of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT"] as const) {
      const s = await seedExported(w);
      const msg = await markSent(w.reviewer, s.draftId!, { channel: "linkedin" });
      expect(msg.company_note).toBeNull();
      await setCompanyStatus(w, s.companyId, standing);
      expect((await listOutreach(w.researcher)).items.find((i) => i.id === msg.id)?.company_note, standing).toBe(standing);
      expect((await companyOutreach(w.researcher, s.companyId)).messages[0]?.company_note, standing).toBe(standing);
      const next = standing === "SUPPRESSED" ? "NO_REPLY" : "MEETING";
      expect(await setOutcome(w.reviewer, msg.id, next), standing).toMatchObject({ outcome: next, company_note: standing });
      // good standing again: the note goes away
      await setCompanyStatus(w, s.companyId, "RESEARCHED");
      expect((await listOutreach(w.reviewer)).items.find((i) => i.id === msg.id)?.company_note, "no note when in good standing").toBeNull();
    }
  }, 300_000);
});
