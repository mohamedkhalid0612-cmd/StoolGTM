/**
 * M5-AC68: Isolation, roles and no draft text in records (m5-kickoff.md decisions 10 and 15; FR-APR-2; NFR-SEC-4; AC27, AC30). Plan: T-M5-A68.
 *  - another organization's draft id is 404 on every draft route and indistinguishable from an id that does not exist;
 *  - a Researcher may read (view, queue, company drafts) and gets 403 on every action (approve, reject, revoke, edit, copy, export), the state is
 *    unchanged and ROLE_DENIED is audited; Admin and Reviewer may act; a Researcher who is also a Reviewer may act;
 *  - no session gets 401;
 *  - no audit row and no refusal body holds draft text (subject, a sentence, a quote); the draft sources log no draft text (static).
 *
 * Live, route level. Skipped until M5_READY=1 (the static log scan is pending until the draft sources exist).
 *
 * Test name -> requirement / test ID
 *   "M5-AC68: another organization ..."   AC68  NFR-SEC-4  T-M5-A68
 *   "M5-AC68: a researcher ..."           AC68  FR-APR-2   (AC27 M5 half)
 *   "M5-AC68: admin and reviewer ..."     AC68  FR-APR-2
 *   "M5-AC68: no session ..."             AC68
 *   "M5-AC68: no draft text ..."          AC68  decision 15
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import {
  NO_SUCH_UUID, approve, approveRaw, copyDraft, copyRaw, countAction, dbDraftById, draftSourceFiles, draftTexts, editDraftRaw, exportRaw, generateDraftRaw, getCompanyDraftsRaw, getDraft, getDraftRaw,
  getQueue, getQueueRaw, logLeakProblems, m5AuditRows, m5SkipReason, makeM5World, rejectRaw, revokeRaw, rowsFor, seedScenario, textLeaks, type M5World, type Scenario,
} from "../support/m5";
import { editedSegments } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC68", skip);

const draftFilesExist = draftSourceFiles().length > 0;

describe.skipIf(!draftFilesExist)("M5-AC68 static: the draft sources log no draft text", () => {
  it("M5-AC68 static: no console or logger call in the draft sources carries the subject, a segment, a quote or a body", () => {
    expect(logLeakProblems(draftSourceFiles())).toEqual([]);
  });
});
if (!draftFilesExist) {
  describe("M5-AC68 static: the draft sources log no draft text", () => {
    it.skip("PENDING: the draft sources are not in this checkout yet (WS-BE, WS-AI)", () => { /* skipped */ });
  });
}

describe.skipIf(!!skip)("M5-AC68: isolation and roles", () => {
  let h: Harness;
  let a: M5World; // organization A: the drafts
  let b: M5World; // organization B: the outsiders
  let ready: Scenario; // DRAFT_READY in A
  let approved: Scenario; // APPROVED in A
  const refusals: HttpResult[] = [];
  const rec = (r: HttpResult): HttpResult => { refusals.push(r); return r; };
  const stateOf = async (id: string) => (await dbDraftById(h, a.org.id, id)).state;
  let auditBefore = 0;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await makeM5World(h, "m5ac68a");
    b = await makeM5World(h, "m5ac68b", { offer: false });
    ready = await seedScenario(a, { draft: {} });
    approved = await seedScenario(a, { draft: {} });
    expect((await approve(a.reviewer, approved.draftId!)).state).toBe("APPROVED");
    auditBefore = (await m5AuditRows(h, a.org.id)).length;
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC68: another organization's id is 404 on every draft route, identical to an id that does not exist; nothing changes", async () => {
    const edit = { subject: "A note about your Leeds site", segments: editedSegments({ leeds: ready.ids.leeds!, careers: ready.ids.careers! }, a.sender) };
    for (const user of [b.admin, b.reviewer]) {
      const calls: { name: string; real: () => Promise<HttpResult>; baseline: () => Promise<HttpResult> }[] = [
        { name: "GET draft", real: () => getDraftRaw(user, ready.draftId!), baseline: () => getDraftRaw(user, NO_SUCH_UUID) },
        { name: "PUT draft", real: () => editDraftRaw(user, ready.draftId!, edit), baseline: () => editDraftRaw(user, NO_SUCH_UUID, edit) },
        { name: "POST approve", real: () => approveRaw(user, ready.draftId!), baseline: () => approveRaw(user, NO_SUCH_UUID) },
        { name: "POST reject", real: () => rejectRaw(user, ready.draftId!), baseline: () => rejectRaw(user, NO_SUCH_UUID) },
        { name: "POST revoke", real: () => revokeRaw(user, approved.draftId!), baseline: () => revokeRaw(user, NO_SUCH_UUID) },
        { name: "POST copy", real: () => copyRaw(user, approved.draftId!, "email"), baseline: () => copyRaw(user, NO_SUCH_UUID, "email") },
        { name: "POST export", real: () => exportRaw(user, [approved.draftId]), baseline: () => exportRaw(user, [NO_SUCH_UUID]) },
        { name: "GET company drafts", real: () => getCompanyDraftsRaw(user, ready.companyId), baseline: () => getCompanyDraftsRaw(user, NO_SUCH_UUID) },
        { name: "POST generate", real: () => generateDraftRaw(user, ready.companyId), baseline: () => generateDraftRaw(user, NO_SUCH_UUID) },
      ];
      for (const c of calls) {
        const res = rec(await c.real());
        const baseline = rec(await c.baseline());
        try { expectCrossOrgDenied(res, baseline); } catch (e) { throw new Error(`${c.name}: ${(e as Error).message}`); }
      }
    }
    expect(await stateOf(ready.draftId!)).toBe("DRAFT_READY");
    expect(await stateOf(approved.draftId!)).toBe("APPROVED");
    expect((await m5AuditRows(h, a.org.id)).length, "nothing was written in A").toBe(auditBefore);
  });

  it("M5-AC68: the queues are separate: B's queue holds none of A's drafts and A's queue holds none of B's", async () => {
    const qb = await getQueue(b.admin);
    expect(qb.items.map((i) => i.id)).not.toContain(ready.draftId);
    expect(qb.counts.all).toBe(0);
    const qa = await getQueue(a.reviewer);
    expect(qa.items.map((i) => i.id)).toContain(ready.draftId);
  });

  it("M5-AC68: a researcher may read: the view, the queue and the company's drafts answer 200", async () => {
    expect((await getDraft(a.researcher, ready.draftId!)).id).toBe(ready.draftId);
    expect((await getQueue(a.researcher)).items.map((i) => i.id)).toContain(ready.draftId);
    expect((await getCompanyDraftsRaw(a.researcher, ready.companyId)).status).toBe(200);
  });

  it("M5-AC68: a researcher's view says what they may do: nothing but read", async () => {
    const view = await getDraft(a.researcher, ready.draftId!);
    expect(view.can).toEqual({ approve: false, reject: false, edit: false, revoke: false, copy: false, export: false });
  });

  it("M5-AC68: a researcher gets 403 on approve, reject, revoke, edit, copy and export; the state is unchanged and ROLE_DENIED is audited", async () => {
    const edit = { subject: "A note about your Leeds site", segments: editedSegments({ leeds: ready.ids.leeds!, careers: ready.ids.careers! }, a.sender) };
    const before = countAction(await m5AuditRows(h, a.org.id), "ROLE_DENIED");
    const calls: [string, () => Promise<HttpResult>][] = [
      ["approve", () => approveRaw(a.researcher, ready.draftId!)],
      ["reject", () => rejectRaw(a.researcher, ready.draftId!)],
      ["edit", () => editDraftRaw(a.researcher, ready.draftId!, edit)],
      ["revoke", () => revokeRaw(a.researcher, approved.draftId!)],
      ["copy", () => copyRaw(a.researcher, approved.draftId!, "email")],
      ["export", () => exportRaw(a.researcher, [approved.draftId])],
    ];
    for (const [name, call] of calls) {
      const res = rec(await call());
      try { expectApiError(res, 403, "FORBIDDEN"); } catch (e) { throw new Error(`${name}: ${(e as Error).message}`); }
    }
    expect(await stateOf(ready.draftId!)).toBe("DRAFT_READY");
    expect(await stateOf(approved.draftId!)).toBe("APPROVED");
    expect(countAction(await m5AuditRows(h, a.org.id), "ROLE_DENIED") - before, "one ROLE_DENIED row for each denial").toBeGreaterThanOrEqual(calls.length);
    expect(rowsFor(await m5AuditRows(h, a.org.id), "DRAFT_EXPORTED")).toEqual([]);
  });

  it("M5-AC68: admin and reviewer may act: reviewer approves and revokes, admin rejects, edits, copies and exports", async () => {
    const s1 = await seedScenario(a, { draft: {} });
    const s2 = await seedScenario(a, { draft: {} });
    const s3 = await seedScenario(a, { draft: {} });
    expect((await approve(a.reviewer, s1.draftId!)).state).toBe("APPROVED");
    expect((await revokeRaw(a.reviewer, s1.draftId!)).status).toBe(200);
    expect((await rejectRaw(a.admin, s2.draftId!)).status).toBe(200);
    expect(await stateOf(s2.draftId!)).toBe("REJECTED");
    const edited = await a.admin.app("PUT", `/api/drafts/${s3.draftId}`, { subject: "A note about your Leeds site", segments: editedSegments({ leeds: s3.ids.leeds!, careers: s3.ids.careers! }, a.sender) });
    expect([200, 201], edited.text.slice(0, 200)).toContain(edited.status);
    expect((await copyDraft(a.admin, approved.draftId!, "email")).draft.state).toBe("EXPORTED");
    expect((await exportRaw(a.reviewer, [approved.draftId])).status).toBe(200);
  });

  it("M5-AC68: a person who is a researcher AND a reviewer may approve (the roles add up)", async () => {
    const s = await seedScenario(a, { draft: { requestedBy: a.researcher.user.id } });
    expect((await approve(a.both, s.draftId!)).state).toBe("APPROVED");
  });

  it("M5-AC68: no session gets 401 on every draft route", async () => {
    const anon = h.clientFor(a.admin.user, { accessToken: null });
    const edit = { subject: "x", segments: [{ text: "y", fact_ids: [] }] };
    for (const [name, res] of [
      ["GET draft", await getDraftRaw(anon, ready.draftId!)], ["GET queue", await getQueueRaw(anon)], ["GET company drafts", await getCompanyDraftsRaw(anon, ready.companyId)],
      ["PUT draft", await editDraftRaw(anon, ready.draftId!, edit)], ["POST approve", await approveRaw(anon, ready.draftId!)], ["POST reject", await rejectRaw(anon, ready.draftId!)],
      ["POST revoke", await revokeRaw(anon, approved.draftId!)], ["POST copy", await copyRaw(anon, approved.draftId!, "email")], ["POST export", await exportRaw(anon, [approved.draftId])],
      ["POST generate", await generateDraftRaw(anon, ready.companyId)],
    ] as const) expect(res.status, `${name}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toBe(401);
    expect(await stateOf(ready.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC68: no draft text in any audit row, and none in any refusal body", async () => {
    const all = await a.h.readAdmin<{ id: string; segments: { text: string }[]; subject: string | null; evidence?: { claim: string; snippet?: string }[] }>("drafts", `select=id,segments,subject,evidence&org_id=eq.${a.org.id}`);
    const texts = all.flatMap((d) => draftTexts(d.subject ?? "", d.segments as never, (d.evidence ?? []) as never));
    expect(texts.length, "there is draft text to look for").toBeGreaterThan(10);
    const audit = await m5AuditRows(h, a.org.id);
    expect(audit.length).toBeGreaterThan(5);
    for (const row of audit) expect(textLeaks(JSON.stringify(row), texts), `${row.action} #${row.id}`).toEqual([]);
    for (const res of refusals) expect(textLeaks(res.text, texts), `HTTP ${res.status} ${res.text.slice(0, 80)}`).toEqual([]);
    // and the details are short ids and numbers, not free text
    for (const row of audit) {
      const leaves: string[] = [];
      const walk = (v: unknown): void => { if (typeof v === "string") leaves.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
      walk(row.details);
      for (const s of leaves) expect(s.length, `${row.action} detail "${s.slice(0, 40)}..."`).toBeLessThanOrEqual(120);
    }
  });
});
