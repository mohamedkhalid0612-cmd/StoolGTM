/**
 * Milestone 6 (WS-BE-3), erase one contact (NFR-PRIV-4): POST /api/privacy/erase-contact. Offline: the fake store and the real route handler; no database, no network.
 *
 * Proved here: only an Admin may erase (Reviewer, Researcher 403, signed out 401); the contact, its LinkedIn tasks and its replies are removed and the answer holds counts only; the drafts that were
 * tied to it are unlinked and the draft text stays; an OBJECTION also suppresses the company (list entry, status, drafts voided) and a DELETION does not; the suppression and client lists are kept;
 * a contact of another organization is 404 and nothing of it changes; a second request is 404; the audit row holds ids and counts only; nothing personal reaches an audit row or a log line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError as ApiErrorBody } from "@/lib/contracts";
import { EraseContactResult } from "@/lib/contracts/governance";
import { POST as postErase } from "@/app/api/privacy/erase-contact/route";
import { ADMIN, ADMIN_B, CONTACT_NAME, CONTACT_URL, ORG, ORG_B, RESEARCHER, REVIEWER, UNKNOWN_ID, as, auditText, auditsOf, newWorld, request, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import type { FakeStore } from "./fake-store";
import type { ReplyRow } from "./reply-store";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const logged = (): string => JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));

beforeEach(() => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
});

const erase = (body: unknown) => postErase(request("POST", body, "http://x/api/privacy/erase-contact"));
const errorOf = async (res: Response): Promise<{ code: string; message: string }> => ApiErrorBody.parse(await res.json()).error;

const reply = (orgId: string, companyId: string, contactId: string, over: Partial<ReplyRow> = {}): ReplyRow => {
  const row: ReplyRow = {
    id: store.id("0e1e1e1e"),
    org_id: orgId,
    company_id: companyId,
    contact_id: contactId,
    outreach_id: null,
    text: "Please do not write to me again.",
    text_hash: store.id("abababab"),
    received_at: "2026-12-10T09:00:00.000Z",
    expires_at: "2027-03-10T09:00:00.000Z",
    state: "CLASSIFIED",
    class: null,
    class_source: null,
    hand_over: [],
    answer_draft_id: null,
    classify_attempts: 0,
    created_at: "2026-12-10T09:00:00.000Z",
    updated_at: "2026-12-10T09:00:00.000Z",
    ...over,
  };
  store.replies.push(row);
  return row;
};

/** A company with one contact that has a message task, a check task, a reply and an answer draft. */
async function world() {
  const companyId = await seedCompany(store, ORG);
  const contact = seedContact(store, ORG, companyId);
  const other = seedContact(store, ORG, companyId, { name: "Another Person", slug: "another-person-1234" });
  const draft = seedDraft(store, ORG, companyId, { state: "APPROVED" });
  const task = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: companyId, contact_id: contact.id, draft });
  const done = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: companyId, contact_id: contact.id });
  const kept = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: companyId, contact_id: other.id });
  const r = reply(ORG, companyId, contact.id);
  const answer = seedDraft(store, ORG, companyId, { state: "DRAFT_READY", version: 2 });
  r.answer_draft_id = answer.id;
  return { companyId, contact, other, draft, answer, task, done, kept, reply: r };
}

describe("who may erase", () => {
  it("a Reviewer and a Researcher are refused (403), a signed-out call is 401, and nothing changes", async () => {
    const x = await world();
    for (const id of [REVIEWER, RESEARCHER]) {
      as(store, id);
      expect((await erase({ contact_id: x.contact.id, kind: "DELETION" })).status).toBe(403);
    }
    as(store, null);
    expect((await erase({ contact_id: x.contact.id, kind: "DELETION" })).status).toBe(401);
    expect(store.linkedinContacts).toHaveLength(2);
    expect(store.replies).toHaveLength(1);
    expect(auditsOf(store, "CONTACT_ERASED")).toHaveLength(0);
  });

  it("refuses a body that is not exactly an id and a kind (400)", async () => {
    const x = await world();
    for (const body of [{}, { contact_id: "nope", kind: "DELETION" }, { contact_id: x.contact.id }, { contact_id: x.contact.id, kind: "ERASE" }, { contact_id: x.contact.id, kind: "DELETION", name: "x" }]) {
      expect((await erase(body)).status).toBe(400);
    }
    expect(store.linkedinContacts).toHaveLength(2);
  });
});

describe("a deletion request", () => {
  it("removes the contact, its tasks and its replies, unlinks its drafts, and answers with counts only", async () => {
    const x = await world();
    const res = await erase({ contact_id: x.contact.id, kind: "DELETION" });
    expect(res.status).toBe(200);
    const body = EraseContactResult.parse(await res.json());
    expect(body).toEqual({ kind: "DELETION", contact_removed: true, tasks_removed: 2, replies_removed: 1, drafts_unlinked: 2, company_suppressed: false });
    expect(JSON.stringify(body)).not.toContain(CONTACT_NAME);

    expect(store.linkedinContacts.map((c) => c.id)).toEqual([x.other.id]);
    expect(store.linkedinTasks.map((t) => t.id)).toEqual([x.kept.id]);
    expect(store.replies).toHaveLength(0);
    // the drafts stay (their text is about the company); only their link to the person is gone
    expect(store.drafts.map((d) => d.id).sort()).toEqual([x.draft.id, x.answer.id].sort());
  });

  it("does not suppress the company and keeps the suppression list and the client list as they were", async () => {
    const x = await world();
    store.lists.push({ org_id: ORG, kind: "suppression", id: store.id("0a1a1a1a"), type: "domain", value: "old-no.example", reason: "asked", added_at: "2026-01-01T00:00:00.000Z" });
    store.lists.push({ org_id: ORG, kind: "clients", id: store.id("0a1a1a1a"), type: "domain", value: "client.example", reason: null, added_at: "2026-01-01T00:00:00.000Z" });
    const before = JSON.stringify(store.lists);
    const status = store.companies.find((c) => c.id === x.companyId)?.status;
    await erase({ contact_id: x.contact.id, kind: "DELETION" });
    expect(JSON.stringify(store.lists)).toBe(before);
    expect(store.companies.find((c) => c.id === x.companyId)?.status).toBe(status);
    expect(store.drafts.find((d) => d.id === x.draft.id)?.state).toBe("APPROVED");
  });

  it("writes one audit row with ids and counts only", async () => {
    const x = await world();
    await erase({ contact_id: x.contact.id, kind: "DELETION" });
    const rows = auditsOf(store, "CONTACT_ERASED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "linkedin_contact", targetId: x.contact.id });
    expect(rows[0].details).toEqual({ contact_id: x.contact.id, company_id: x.companyId, kind: "DELETION", tasks_removed: 2, replies_removed: 1, drafts_unlinked: 2, company_suppressed: false });
    for (const secret of [CONTACT_NAME, CONTACT_URL, "Please do not write", "Quentin", "linkedin.com"]) {
      expect(auditText(store)).not.toContain(secret);
      expect(logged()).not.toContain(secret);
    }
  });

  it("a second request for the same contact is 404 and writes no second audit row", async () => {
    const x = await world();
    expect((await erase({ contact_id: x.contact.id, kind: "DELETION" })).status).toBe(200);
    const again = await erase({ contact_id: x.contact.id, kind: "DELETION" });
    expect(again.status).toBe(404);
    expect((await errorOf(again)).code).toBe("NOT_FOUND");
    expect(auditsOf(store, "CONTACT_ERASED")).toHaveLength(1);
  });

  it("an unknown contact is 404", async () => {
    await world();
    expect((await erase({ contact_id: UNKNOWN_ID, kind: "DELETION" })).status).toBe(404);
  });
});

describe("an objection", () => {
  it("also suppresses the company: a list entry, the status, and the drafts that have not left the product are voided", async () => {
    const x = await world();
    const company = store.companies.find((c) => c.id === x.companyId);
    const res = await erase({ contact_id: x.contact.id, kind: "OBJECTION" });
    expect(res.status).toBe(200);
    expect(EraseContactResult.parse(await res.json())).toMatchObject({ kind: "OBJECTION", contact_removed: true, company_suppressed: true });
    expect(company?.status).toBe("SUPPRESSED");
    const entries = store.lists.filter((l) => l.org_id === ORG && l.kind === "suppression");
    expect(entries.map((e) => e.value)).toEqual([company?.domain.toLowerCase()]);
    expect(entries[0].reason).not.toContain(CONTACT_NAME);
    expect(auditsOf(store, "SUPPRESSION_ADDED")).toHaveLength(1); // the same row the Admin's own list upload writes
    expect(store.drafts.find((d) => d.id === x.draft.id)?.state).toBe("VOIDED");
    expect(store.linkedinContacts.map((c) => c.id)).toEqual([x.other.id]);
    expect(auditsOf(store, "CONTACT_ERASED")[0].details).toMatchObject({ kind: "OBJECTION", company_suppressed: true });
  });

  it("an objection for a company that is already suppressed still says so and removes the contact", async () => {
    const x = await world();
    await erase({ contact_id: x.other.id, kind: "OBJECTION" });
    const res = await erase({ contact_id: x.contact.id, kind: "OBJECTION" });
    expect(EraseContactResult.parse(await res.json()).company_suppressed).toBe(true);
    expect(store.linkedinContacts).toHaveLength(0);
    expect(store.lists.filter((l) => l.kind === "suppression")).toHaveLength(1); // one entry, not two
  });
});

describe("another organization", () => {
  it("a contact of another organization is 404, exactly like a missing one, and nothing of it changes", async () => {
    const x = await world();
    as(store, ADMIN_B);
    const res = await erase({ contact_id: x.contact.id, kind: "OBJECTION" });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("NOT_FOUND");
    expect(store.linkedinContacts).toHaveLength(2);
    expect(store.linkedinTasks).toHaveLength(3);
    expect(store.replies).toHaveLength(1);
    expect(store.lists.filter((l) => l.kind === "suppression")).toHaveLength(0);
    expect(store.companies.find((c) => c.id === x.companyId)?.status).not.toBe("SUPPRESSED");
    expect(auditsOf(store, "CONTACT_ERASED")).toHaveLength(0);
  });

  it("an erase in one organization leaves the other organization's contacts, tasks and replies alone", async () => {
    const x = await world();
    const companyB = await seedCompany(store, ORG_B, "Other Clinics");
    const contactB = seedContact(store, ORG_B, companyB, { name: "Person B", slug: "person-b-9999" });
    const taskB = seedTask(store, ORG_B, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: companyB, contact_id: contactB.id });
    reply(ORG_B, companyB, contactB.id);
    await erase({ contact_id: x.contact.id, kind: "OBJECTION" });
    expect(store.linkedinContacts.some((c) => c.id === contactB.id)).toBe(true);
    expect(store.linkedinTasks.some((t) => t.id === taskB.id)).toBe(true);
    expect(store.replies.filter((r) => r.org_id === ORG_B)).toHaveLength(1);
    expect(store.lists.filter((l) => l.org_id === ORG_B)).toHaveLength(0);
  });
});
