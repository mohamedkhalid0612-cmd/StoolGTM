/**
 * Milestone 6 (WS-SEC): the data-subject request and the retention job against the real app and the real database (contract lib/contracts/governance.ts; PRD NFR-PRIV-2, NFR-PRIV-4). WRITTEN, NOT RUN by its
 * author: the coordinator runs it after the M6 migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing): the three Supabase variables, APP_BASE_URL = the MOCK-AI app and M5_READY=1 (the same app as the CR-018 suites). For the retention cases also
 * AUTOPILOT_TICK_SECRET in THIS process (at least 16 characters, the SAME value the server was started with; put into one header, never printed); without it those cases skip with a printed reason.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/M6-privacy.test.ts --no-file-parallelism
 *
 * WHAT IT PROVES, each as its own case:
 *   who / what   only an Admin erases (Reviewer and Researcher 403, nobody signed in 401); a bad id, a bad kind, a missing field and an unknown key are 400 and remove nothing;
 *   deletion     DELETION removes the contact, its LinkedIn tasks and its replies, keeps the company (not suppressed) and its drafts, answers COUNTS only that match what was in the database, and leaves ONE
 *                CONTACT_ERASED audit row of ids and counts (no name, no profile link, no reply text); asking again is 404;
 *   objection    OBJECTION does the same and also suppresses the company (status SUPPRESSED, an entry on the suppression list), says so, and leaves one audit row; a contact of another company is untouched;
 *   other org    a contact that belongs to another organization is 404, exactly like one that does not exist (same answer), and nothing of it is touched or audited as an erase;
 *   retention    (needs the secret) the route refuses a caller without it; it removes what is older than the limits (a finding and a draft over 12 months, a contact unused for 12 months, a finished LinkedIn
 *                task over 90 days where the task guard lets a test age one) and keeps what is newer; it NEVER removes the suppression list, the client list, an active organization's companies or any audit
 *                row; a second run removes nothing more of the same; the answer is counts only.
 *   leaks        no made-up name, profile link or reply text in any answer or audit row of this file.
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the erase answers 200 with EraseContactResult; an unknown or foreign contact is 404 NOT_FOUND; a schema failure is 400 VALIDATION_FAILED;
 *   - rows are aged by writing `created_at` (findings, drafts, contacts) or `added_at` (lists) at insert with the secret key; the retention job reads those columns;
 *   - the task guard may refuse a change of `finished_at` on a finished task: then the old-task step is reported and skipped, not failed (the 90-day rule is proven offline by lib/server/m6-retention*.test.ts);
 *   - the retention job works across the whole shared development database, so only THIS file's rows are asserted, and the result counts are only checked for being at least what this file seeded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RETENTION_DAYS } from "../../lib/contracts/governance";
import { announceSkip, appBase, live } from "../support/env";
import { allAuditRows, forceEnd, forceClaim, makeLight, newCompany, patchTask, seedContact, seedDevice, seedTask, dbTasks, type M5World } from "../support/cr016-live";
import { seedReplyRow, dbReplies } from "../support/cr018-f2f4-live";
import { prdFacts } from "../fixtures/drafts";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import { callRetention, countTable, dbAudit, DAY_MS, errorCode, m6, m6Skip, NIL_UUID, personalLeaks, retentionSecret, runRetention } from "../security/m6-live-kit";

const skip = m6Skip(true);
announceSkip("M6-privacy (erase and retention)", skip);
announceSkip("M6-privacy (retention cases: need AUTOPILOT_TICK_SECRET in this process)", skip ? null : retentionSecret() ? null : "AUTOPILOT_TICK_SECRET is not set (at least 16 characters, the same value as the server's): the retention cases are skipped");

const LONG = 900_000;
const MARK = "ZXMARKPRIV";
const ago = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString();

describe.skipIf(!!skip)("M6 privacy: erase one contact, objection, other organization, retention (real app, real database)", () => {
  let h: Harness;
  let A: M5World;
  let B: M5World;
  const seen: string[] = [];
  const note = (res: HttpResult): HttpResult => {
    seen.push(res.text);
    return res;
  };
  /** The company, a contact with made-up name and link, one waiting task and two stored replies. */
  async function makeSubject(w: M5World, tag: string) {
    const company = await newCompany(w, { name: `Priv ${MARK} ${tag} Ltd` });
    const domain = (await h.readAdmin<{ domain_normalized: string }>("companies", `select=domain_normalized&org_id=eq.${w.org.id}&id=eq.${company.id}`))[0]!.domain_normalized;
    const contact = await seedContact(w, company.id, tag, { name: `Person ${MARK} ${tag}`, state: "REQUEST_QUEUED" }); // a connect task needs a queued request on its contact
    const taskId = await seedTask(w, { kind: "CONNECT", companyId: company.id, contactId: contact.id });
    const replyTexts = [`Reply ${MARK} ${tag} one`, `Reply ${MARK} ${tag} two`];
    for (const text of replyTexts) await seedReplyRow(w, { companyId: company.id, contactId: contact.id, text });
    return { company, domain, contact, taskId, replyTexts, needles: [MARK, contact.slug] };
  }
  const companyStatus = async (w: M5World, id: string): Promise<string | undefined> => (await h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${w.org.id}&id=eq.${id}`))[0]?.status;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    A = await makeLight(h, "m6priva");
    B = await makeLight(h, "m6privb");
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
  }, LONG);

  describe("erase one contact", () => {
    it("only an Admin erases; a bad body is 400; nothing is removed by a refused call", async () => {
      const s = await makeSubject(A, "refuse");
      for (const c of [A.reviewer, A.researcher]) {
        const res = note(await m6(c).erase({ contact_id: s.contact.id, kind: "DELETION" }));
        expect(res.status, `${c.user.roles.join("+")} is refused`).toBe(403);
        expect(errorCode(res)).toBe("FORBIDDEN");
      }
      const out = h.clientFor(A.admin.user, { accessToken: null });
      expect((await m6(out).erase({ contact_id: s.contact.id, kind: "DELETION" })).status, "nobody signed in").toBe(401);
      for (const bad of [{}, { contact_id: s.contact.id }, { kind: "DELETION" }, { contact_id: "not-a-uuid", kind: "DELETION" }, { contact_id: s.contact.id, kind: "ERASE" }, { contact_id: s.contact.id, kind: "deletion" }, { contact_id: s.contact.id, kind: "DELETION", name: "x" }, { contact_id: s.contact.id, kind: "DELETION", org_id: B.org.id }, []]) {
        const res = note(await m6(A.admin).erase(bad));
        expect(res.status, `${JSON.stringify(bad)} is refused`).toBe(400);
        expect(errorCode(res)).toBe("VALIDATION_FAILED");
      }
      expect(await countTable(h, "outreach_contacts", A.org.id, `&id=eq.${s.contact.id}`), "the contact is still there").toBe(1);
      expect((await dbReplies(h, A.org.id, `&contact_id=eq.${s.contact.id}`)).length, "and its replies").toBe(2);
      expect(await dbAudit(h, A.org.id, "&action=eq.CONTACT_ERASED"), "no erase row").toHaveLength(0);
    }, LONG);

    it("DELETION removes the contact, its tasks and replies; keeps the company and its drafts; counts only; one audit row; asking again is 404", async () => {
      const s = await makeSubject(A, "delete");
      const draftsBefore = await countTable(h, "drafts", A.org.id);
      const tasksBefore = (await dbTasks(h, A.org.id, `&contact_id=eq.${s.contact.id}`)).length;
      const statusBefore = await companyStatus(A, s.company.id);
      const res = note(await m6(A.admin).erase({ contact_id: s.contact.id, kind: "DELETION" }));
      expect(res.status, `erase (HTTP ${res.status} ${errorCode(res)})`).toBe(200);
      expect(res.json, "the answer is counts and yes/no only, and they match what was there").toMatchObject({ kind: "DELETION", contact_removed: true, tasks_removed: tasksBefore, replies_removed: 2, company_suppressed: false });
      expect(Object.keys(res.json as object).sort(), "exactly the fields of the contract").toEqual(["company_suppressed", "contact_removed", "drafts_unlinked", "kind", "replies_removed", "tasks_removed"]);
      expect(await countTable(h, "outreach_contacts", A.org.id, `&id=eq.${s.contact.id}`), "the contact is gone").toBe(0);
      expect((await dbTasks(h, A.org.id, `&contact_id=eq.${s.contact.id}`)).length, "its tasks are gone").toBe(0);
      expect((await dbReplies(h, A.org.id, `&contact_id=eq.${s.contact.id}`)).length, "its replies are gone").toBe(0);
      expect(await companyStatus(A, s.company.id), "the company keeps its status (not suppressed)").toBe(statusBefore);
      expect(await countTable(h, "drafts", A.org.id), "no draft was deleted").toBe(draftsBefore);
      const rows = (await dbAudit(h, A.org.id, "&action=eq.CONTACT_ERASED")).filter((r) => r.target_id === s.contact.id || JSON.stringify(r.details).includes(s.contact.id));
      expect(rows, "ONE audit row for this erase").toHaveLength(1);
      expect(rows[0]!.actor, "the Admin is the actor").toBe(A.admin.user.id);
      expect(JSON.stringify(rows[0]!.details), "the row names the kind and the counts").toContain("DELETION");
      expect(personalLeaks(rows, [...s.needles, ...s.replyTexts]), "no name, link or text in the audit row").toEqual([]);
      expect(personalLeaks(res.json, [...s.needles, ...s.replyTexts]), "none in the answer").toEqual([]);
      const again = note(await m6(A.admin).erase({ contact_id: s.contact.id, kind: "DELETION" }));
      expect(again.status, "a second request finds nothing").toBe(404);
      expect(errorCode(again)).toBe("NOT_FOUND");
    }, LONG);

    it("OBJECTION also suppresses the company (status and list entry), says so, and leaves one audit row; another company's contact is untouched", async () => {
      const s = await makeSubject(A, "object");
      const other = await makeSubject(A, "bystander");
      const res = note(await m6(A.admin).erase({ contact_id: s.contact.id, kind: "OBJECTION" }));
      expect(res.status, `objection (HTTP ${res.status} ${errorCode(res)})`).toBe(200);
      expect(res.json).toMatchObject({ kind: "OBJECTION", contact_removed: true, replies_removed: 2, company_suppressed: true });
      expect(await companyStatus(A, s.company.id), "the company is SUPPRESSED").toBe("SUPPRESSED");
      const entries = await h.readAdmin<{ type: string; value: string; reason: string | null }>("suppression_entries", `select=type,value,reason&org_id=eq.${A.org.id}&value=eq.${s.domain}`);
      expect(entries, "the domain is on the suppression list").toHaveLength(1);
      expect(personalLeaks(entries, [MARK, "Person"]), "the entry holds no name").toEqual([]);
      expect(await countTable(h, "outreach_contacts", A.org.id, `&id=eq.${s.contact.id}`), "the contact is gone").toBe(0);
      expect(await countTable(h, "outreach_contacts", A.org.id, `&id=eq.${other.contact.id}`), "the other company's contact stays").toBe(1);
      expect(await companyStatus(A, other.company.id), "the other company is not suppressed").not.toBe("SUPPRESSED");
      const rows = (await dbAudit(h, A.org.id, "&action=eq.CONTACT_ERASED")).filter((r) => JSON.stringify(r.details).includes(s.contact.id));
      expect(rows, "one audit row").toHaveLength(1);
      expect(JSON.stringify(rows[0]!.details)).toContain("OBJECTION");
      expect(personalLeaks([rows, res.json], [...s.needles, ...s.replyTexts]), "no personal data").toEqual([]);
      expect((await m6(A.admin).erase({ contact_id: s.contact.id, kind: "OBJECTION" })).status, "asking again").toBe(404);
    }, LONG);

    it("a contact of another organization is 404, the same answer as one that does not exist; nothing of it is touched", async () => {
      const s = await makeSubject(A, "foreign");
      const foreign = note(await m6(B.admin).erase({ contact_id: s.contact.id, kind: "OBJECTION" }));
      const missing = note(await m6(B.admin).erase({ contact_id: NIL_UUID, kind: "OBJECTION" }));
      expect(foreign.status, "a foreign contact is 404").toBe(404);
      expect({ status: foreign.status, code: errorCode(foreign), json: foreign.json }, "and answers exactly like a contact that does not exist").toEqual({ status: missing.status, code: errorCode(missing), json: missing.json });
      expect(await countTable(h, "outreach_contacts", A.org.id, `&id=eq.${s.contact.id}`), "A's contact is untouched").toBe(1);
      expect(await companyStatus(A, s.company.id), "A's company is not suppressed").not.toBe("SUPPRESSED");
      expect((await dbReplies(h, A.org.id, `&contact_id=eq.${s.contact.id}`)).length, "A's replies are untouched").toBe(2);
      expect((await dbAudit(h, A.org.id, "&action=eq.CONTACT_ERASED")).filter((r) => JSON.stringify(r.details).includes(s.contact.id)), "no erase row in A").toHaveLength(0);
    }, LONG);
  });

  describe("retention (needs AUTOPILOT_TICK_SECRET)", () => {
    it("the route refuses a caller without the secret", async () => {
      expect((await callRetention(appBase!)).status, "no header").toBe(401);
      expect((await callRetention(appBase!, { authorization: "Bearer not-the-secret-not-the-secret" })).status, "a wrong secret").toBe(401);
      expect((await A.admin.app("POST", "/api/privacy/retention", {})).status, "a signed-in Admin alone").toBe(401);
    }, LONG);

    it.skipIf(!retentionSecret())("removes what is older than the limits, keeps what is newer, and NEVER the suppression list, the client list, the companies of an active organization or the audit log; a second run removes nothing more", async () => {
      const facts = prdFacts();
      const f = facts.leeds;
      const company = await newCompany(A, { name: `Retain ${MARK} Ltd` });
      const finding = (created_at: string) => h.seed<{ id: string }>("findings", { org_id: A.org.id, company_id: company.id, claim: f.claim, label: f.label, ...(f.field ? { field: f.field } : {}), ...(f.signal_type ? { signal_type: f.signal_type } : {}), ...(f.snippet ? { snippet: f.snippet } : {}), ...(f.source_url ? { source_url: f.source_url } : {}), ...(f.retrieved_at ? { retrieved_at: f.retrieved_at } : {}), ...(f.published_on ? { published_on: f.published_on } : {}), created_at });
      const draft = (created_at: string, version: number) => h.seed<{ id: string }>("drafts", { org_id: A.org.id, company_id: company.id, version, subject: "A short note", segments: [{ type: "question", text: "A short question?", fact_ids: [] }], state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [], created_at });
      const contact = (created_at: string, tag: string) => h.seed<{ id: string }>("outreach_contacts", { org_id: A.org.id, company_id: company.id, name: `Person ${MARK} ${tag}`, profile_url: `https://www.linkedin.com/in/${h.runId.replace(/[^a-z0-9]/gi, "")}${tag}`, created_at });

      const oldFinding = await finding(ago(RETENTION_DAYS.findings + 30));
      const newFinding = await finding(ago(10));
      const oldDraft = await draft(ago(RETENTION_DAYS.drafts + 30), 1);
      const newDraft = await draft(ago(10), 2);
      const oldContact = await contact(ago(RETENTION_DAYS.unused_contacts + 30), "old");
      const newContact = await contact(ago(10), "new");
      // the lists and the audit log: very old, must survive
      await h.seed("suppression_entries", { org_id: A.org.id, type: "domain", value: `old-${h.runId.replace(/[^a-z0-9]/gi, "").toLowerCase()}.example`, reason: "QA", added_at: ago(800) });
      await h.seed("client_entries", { org_id: A.org.id, domain: `client-${h.runId.replace(/[^a-z0-9]/gi, "").toLowerCase()}.example`, added_at: ago(800) });
      // a finished LinkedIn task aged over 90 days, if the task guard lets a test age one
      const device = await seedDevice(A);
      const taskCompany = await newCompany(A);
      const oldTask = await seedTask(A, { kind: "CONNECT", companyId: taskCompany.id, contactId: (await seedContact(A, taskCompany.id, "oldtask", { state: "REQUEST_QUEUED" })).id });
      await forceClaim(h, A.org.id, oldTask, device, { claimedAgoMs: (RETENTION_DAYS.linkedin_tasks + 30) * DAY_MS });
      await forceEnd(h, A.org.id, oldTask, "COMPLETED", "REQUESTED");
      const aged = await patchTask(h, A.org.id, oldTask, { finished_at: ago(RETENTION_DAYS.linkedin_tasks + 30) }, { allowFail: true });
      const taskAged = aged.status < 300;

      const counts = {
        suppression: await countTable(h, "suppression_entries", A.org.id),
        clients: await countTable(h, "client_entries", A.org.id),
        companies: await countTable(h, "companies", A.org.id),
        audit: (await allAuditRows(h, A.org.id)).map((r) => r.id),
      };

      const first = await runRetention(appBase!);
      expect(Object.keys(first).sort(), "counts only, exactly the contract's fields").toEqual(["cancelled_organizations_deleted", "contacts_removed", "drafts_removed", "findings_removed", "linkedin_tasks_removed", "run_logs_removed"]);
      expect(first.findings_removed, "at least the old finding").toBeGreaterThanOrEqual(1);
      expect(first.drafts_removed, "at least the old draft").toBeGreaterThanOrEqual(1);
      expect(first.contacts_removed, "at least the old contact").toBeGreaterThanOrEqual(1);
      const exists = async (table: string, id: string): Promise<boolean> => (await countTable(h, table, A.org.id, `&id=eq.${id}`)) === 1;
      expect(await exists("findings", oldFinding.id), "the old finding is gone").toBe(false);
      expect(await exists("findings", newFinding.id), "the new finding stays").toBe(true);
      expect(await exists("drafts", oldDraft.id), "the old draft is gone").toBe(false);
      expect(await exists("drafts", newDraft.id), "the new draft stays").toBe(true);
      expect(await exists("outreach_contacts", oldContact.id), "the old unused contact is gone").toBe(false);
      expect(await exists("outreach_contacts", newContact.id), "the new contact stays").toBe(true);
      if (taskAged) {
        expect(first.linkedin_tasks_removed, "at least the old finished task").toBeGreaterThanOrEqual(1);
        expect(await exists("linkedin_tasks", oldTask), "the old finished task is gone").toBe(false);
      } else console.warn("[M6-privacy] the task guard refused aging a finished task: the 90-day step is not asserted here (offline tests cover it)");

      expect(await countTable(h, "suppression_entries", A.org.id), "the suppression list is untouched").toBe(counts.suppression);
      expect(await countTable(h, "client_entries", A.org.id), "the client list is untouched").toBe(counts.clients);
      expect(await countTable(h, "companies", A.org.id), "an active organization keeps every company").toBe(counts.companies);
      const auditAfter = (await allAuditRows(h, A.org.id)).map((r) => r.id);
      expect(counts.audit.every((id) => auditAfter.includes(id)), "not one audit row was removed").toBe(true);
      expect(await h.readAdmin("organizations", `select=id&id=eq.${A.org.id}`), "the organization itself stays").toHaveLength(1);

      const findingsAfterFirst = await countTable(h, "findings", A.org.id);
      const second = await runRetention(appBase!);
      expect(await countTable(h, "findings", A.org.id), "a second run removes nothing more of this organization's findings").toBe(findingsAfterFirst);
      expect(await exists("findings", newFinding.id), "and keeps the new finding").toBe(true);
      expect(second.findings_removed, "idempotent: the old finding cannot be removed twice (other organizations' rows may be)").toBeGreaterThanOrEqual(0);
    }, LONG);
  });

  it("no made-up name, profile link or reply text in any answer this file got", () => {
    expect(personalLeaks(seen, [MARK]), "clean").toEqual([]);
  });
});
