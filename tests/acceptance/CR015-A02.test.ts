/**
 * CR015-A02: Roles (CR-015 phase A; kickoff decision 2; milestone-05b-outreach C15-A02; NFR-SEC-1).
 * A Researcher cannot mark a draft as sent, set an outcome or change a follow-up date: 403 FORBIDDEN, one ROLE_DENIED audit row per refused call, and nothing
 * changes. A request without a session is 401 on every route. Every role of the organization (Admin, Reviewer, Researcher, a two-role person) reads the list
 * and the company's messages; only a Reviewer or an Admin is told they may update. No answer carries a user id.
 *
 * Live, route level (mock-AI production build, M5_READY=1, the CR-015 migrations applied). Skipped, never passed, otherwise.
 *
 * Test name -> requirement / test ID
 *   "CR015-A02: ..."   C15-A02   FR-OUT-3, NFR-SEC-1
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import { makeM5World, type M5World } from "../support/m5";
import {
  addDaysIso, anonymous, auditCount, companyOutreach, companyOutreachRaw, cr015SkipReason, dbOutreach, getSummary, listOutreach, listOutreachRaw, markSent, markSentRaw, outreachAuditRows,
  seedExported, setFollowUpRaw, setOutcomeRaw, summaryRaw, utcToday,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-A02", skip);

describe.skipIf(!!skip)("CR015-A02: a Researcher cannot write, everyone can read", () => {
  let h: Harness;
  let w: M5World;
  let sentDraftCompany: string;
  let messageId: string;
  let openDraftId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15a02", { offer: false });
    const a = await seedExported(w);
    sentDraftCompany = a.companyId;
    messageId = (await markSent(w.reviewer, a.draftId!, { channel: "email", follow_up_on: addDaysIso(utcToday(), 3) })).id;
    openDraftId = (await seedExported(w)).draftId!;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  it("CR015-A02: a Researcher gets 403 FORBIDDEN on mark as sent, set outcome and set follow-up; each refusal is one ROLE_DENIED row; nothing changes", async () => {
    const rowsBefore = JSON.stringify(await dbOutreach(h, w.org.id));
    const auditBefore = (await outreachAuditRows(h, w.org.id)).length;
    const calls: [string, () => Promise<{ status: number; text: string; json: unknown; headers: Headers }>][] = [
      ["POST /sent", () => markSentRaw(w.researcher, openDraftId, { channel: "email" })],
      ["PUT /outcome", () => setOutcomeRaw(w.researcher, messageId, "REPLIED")],
      ["PUT /follow-up", () => setFollowUpRaw(w.researcher, messageId, addDaysIso(utcToday(), 4))],
    ];
    for (const [label, call] of calls) {
      const denied = await auditCount(h, w.org.id, "ROLE_DENIED");
      expectApiError(await call(), 403, "FORBIDDEN");
      expect(await auditCount(h, w.org.id, "ROLE_DENIED"), `${label} writes exactly one ROLE_DENIED row`).toBe(denied + 1);
    }
    expect(JSON.stringify(await dbOutreach(h, w.org.id)), "no row changed and none was added").toBe(rowsBefore);
    expect((await outreachAuditRows(h, w.org.id)).length, "no OUTREACH_* audit row").toBe(auditBefore);
    // the refusal also holds with a body that would be refused for another reason (the role is checked before the body)
    expectApiError(await markSentRaw(w.researcher, openDraftId, {}), 403, "FORBIDDEN");
    expectApiError(await setOutcomeRaw(w.researcher, messageId, "not an outcome"), 403, "FORBIDDEN");
  }, 180_000);

  it("CR015-A02: a request without a session gets 401 on every outreach route", async () => {
    for (const [method, path, body] of [
      ["POST", `/api/drafts/${openDraftId}/sent`, { channel: "email" }],
      ["PUT", `/api/outreach/${messageId}/outcome`, { outcome: "REPLIED" }],
      ["PUT", `/api/outreach/${messageId}/follow-up`, { follow_up_on: null }],
      ["GET", "/api/outreach", undefined],
      ["GET", `/api/companies/${sentDraftCompany}/outreach`, undefined],
    ] as const) {
      const res = await anonymous(appBase!, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    expect((await dbOutreach(h, w.org.id)).find((r) => r.id === messageId)).toMatchObject({ outcome: null });
  }, 120_000);

  it("CR015-A02: every role reads the list, the company's messages and the Home numbers; only a Reviewer or an Admin is told they may update; only the marker is 'you'", async () => {
    const clients: [string, TestClient, boolean, boolean][] = [
      ["admin", w.admin, true, false],
      ["reviewer", w.reviewer, true, true],
      ["researcher", w.researcher, false, false],
      ["researcher+reviewer", w.both, true, false],
    ];
    for (const [who, c, canUpdate, isMarker] of clients) {
      const list = await listOutreach(c);
      const mine = list.items.find((i) => i.id === messageId);
      expect(mine, `${who} sees the message`).toBeDefined();
      expect(mine, who).toMatchObject({ can_update: canUpdate, sent_by_you: isMarker });
      expect(list.counts.all, `${who}: counts`).toBeGreaterThanOrEqual(1);
      const company = await companyOutreach(c, sentDraftCompany);
      expect(company.messages.map((m) => m.id), `${who}: the company's messages`).toEqual([messageId]);
      expect((await getSummary(c)).outreach?.contacted, `${who}: the Home numbers`).toBe(1);
      for (const res of [await listOutreachRaw(c), await companyOutreachRaw(c, sentDraftCompany), await summaryRaw(c)]) {
        for (const user of [w.reviewer.user.id, w.admin.user.id, w.researcher.user.id, w.both.user.id]) expect(res.text, `${who}: no user id in an answer`).not.toContain(user);
        for (const key of ["sent_by", "outcome_by"]) expect(res.text, `${who}: no ${key} field`).not.toContain(`"${key}"`);
      }
    }
  }, 180_000);

  it("CR015-A02: a Reviewer-only person (not an Admin) is not refused by role on any write: the role of the Reviewer is enough", async () => {
    const a = await seedExported(w);
    const msg = await markSent(w.reviewer, a.draftId!, { channel: "linkedin" });
    expect(msg.can_update).toBe(true);
    const out = await setOutcomeRaw(w.reviewer, msg.id, "NO_REPLY");
    expect(out.status, out.text.slice(0, 200)).toBe(200);
    const fu = await setFollowUpRaw(w.reviewer, msg.id, addDaysIso(utcToday(), 2));
    expect(fu.status, fu.text.slice(0, 200)).toBe(200);
  }, 180_000);
});
