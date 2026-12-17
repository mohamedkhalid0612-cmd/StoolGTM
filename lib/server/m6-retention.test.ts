/**
 * Milestone 6 (WS-BE-3), the retention job and the deletion of a cancelled organization (NFR-PRIV-2, FR-CAP-5). Offline: the fake store and the real route and tick; no database, no network.
 *
 * Proved here: each period (findings, drafts 12 months, run logs 24 months, finished tasks 90 days, unused contacts 12 months) removes the old and keeps the recent; a draft with a live task, a parent
 * with a newer follow-up and a do-not-contact person stay; the suppression list, the client list, the companies and the audit log are never touched; every step is bounded and a repeat run finds
 * nothing more; an organization whose `delete_after` passed is deleted in batches with ONE deletion record and another organization is untouched; the route needs the tick secret and answers counts only;
 * the Autopilot tick runs the job (once an hour, not for a single-organization run); a failing step logs its error kind only and the others still run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RETENTION_DAYS, RetentionResult } from "@/lib/contracts/governance";
import { ApiError as ApiErrorBody } from "@/lib/contracts";
import { POST as postRetention } from "@/app/api/privacy/retention/route";
import { ADMIN, CONTACT_NAME, DAY, ORG, ORG_B, START, as, auditText, auditsOf, newWorld, request, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import { resetAutopilotTickMemory, runAutopilotTick } from "./autopilot-tick-service";
import type { FakeStore } from "./fake-store";
import { setOrgDeleteAfterForTest, pickDeletableDrafts } from "./privacy-store";
import { RETENTION_BATCH, RETENTION_ORG_COMPANIES_PER_RUN, RETENTION_TICK_MIN_GAP_MS, resetRetentionTickMemory, runRetention } from "./retention-service";
import type { ReplyRow } from "./reply-store";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const logged = (): string => JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));
const SECRET = "retention-secret-0123456789-abcdef";

beforeEach(() => {
  w = newWorld();
  store = w.store;
  resetAutopilotTickMemory();
  resetRetentionTickMemory();
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  vi.unstubAllEnvs();
  resetWorld();
});

const NOW = new Date(START);
const ago = (days: number, extra = 0): string => new Date(NOW.getTime() - days * DAY - extra).toISOString();
const OLD_FINDING = ago(RETENTION_DAYS.findings + 10);
const FRESH = ago(10);

async function addFinding(org: string, companyId: string, createdAt: string): Promise<void> {
  store.findings.push({ id: store.id("0f0f0f0f"), claim: "x", label: "VERIFIED_SOURCE", resolution: null, org_id: org, company_id: companyId, run_id: "r", created_at: createdAt } as never);
}
const reply = (orgId: string, companyId: string, contactId: string, receivedAt: string): void => {
  const row: ReplyRow = {
    id: store.id("0e1e1e1e"), org_id: orgId, company_id: companyId, contact_id: contactId, outreach_id: null, text: null, text_hash: null, received_at: receivedAt, expires_at: receivedAt,
    state: "CLOSED", class: null, class_source: null, hand_over: [], answer_draft_id: null, classify_attempts: 0, created_at: receivedAt, updated_at: receivedAt,
  };
  store.replies.push(row);
};
const run = () => runRetention(store, NOW);

describe("what each period removes", () => {
  it("findings older than 12 months go; recent ones stay; other organizations' findings follow the same rule", async () => {
    const a = await seedCompany(store, ORG);
    const b = await seedCompany(store, ORG_B, "B Clinics");
    await addFinding(ORG, a, OLD_FINDING);
    await addFinding(ORG, a, FRESH);
    await addFinding(ORG_B, b, OLD_FINDING);
    await addFinding(ORG_B, b, FRESH);
    const result = await run();
    expect(result.findings_removed).toBe(2);
    expect(store.findings).toHaveLength(2);
    expect(store.findings.every((f) => (f as unknown as { created_at: string }).created_at === FRESH)).toBe(true);
  });

  it("drafts older than 12 months go with their tasks and outreach record; recent drafts stay; a draft with a live task stays", async () => {
    const c = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, c);
    const old = seedDraft(store, ORG, c, { state: "EXPORTED", version: 1 });
    old.created_at = ago(RETENTION_DAYS.drafts + 5);
    const recent = seedDraft(store, ORG, c, { state: "EXPORTED", version: 2 });
    recent.created_at = FRESH;
    const busy = seedDraft(store, ORG, c, { state: "APPROVED", version: 3 });
    busy.created_at = ago(RETENTION_DAYS.drafts + 50);
    seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: c, contact_id: contact.id, draft: busy });
    const doneTask = seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: c, contact_id: contact.id, draft: old, finished_at: FRESH });
    const result = await run();
    expect(result.drafts_removed).toBe(1);
    expect(store.drafts.map((d) => d.id).sort()).toEqual([recent.id, busy.id].sort());
    expect(store.linkedinTasks.some((t) => t.id === doneTask.id)).toBe(false); // it went with its draft
    expect(store.linkedinTasks.filter((t) => t.draft_id === busy.id)).toHaveLength(1);
  });

  it("an old first message that a newer follow-up names as its parent stays until the follow-up goes", async () => {
    const c = await seedCompany(store, ORG);
    const parent = seedDraft(store, ORG, c, { state: "EXPORTED", version: 1 });
    parent.created_at = ago(RETENTION_DAYS.drafts + 100);
    const child = seedDraft(store, ORG, c, { state: "EXPORTED", version: 2, sequence: 2, parent: parent.id });
    child.created_at = FRESH;
    expect((await run()).drafts_removed).toBe(0);
    expect(store.drafts).toHaveLength(2);
    child.created_at = ago(RETENTION_DAYS.drafts + 10);
    expect((await run()).drafts_removed).toBe(2); // newest first, then the parent in the same batch
    expect(store.drafts).toHaveLength(0);
  });

  it("run log lines older than 24 months go and newer ones stay", async () => {
    const c = await seedCompany(store, ORG);
    const runId = store.id("0b1b1b1b");
    store.runs.push({ org_id: ORG, id: runId, company_id: c, status: "RESEARCHED", message: "", pages_fetched: 1, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: ago(900) });
    const line = (id: number, at: string) => store.runLog.push({ org_id: ORG, run_id: runId, id, at, event: "fetch", url: null, http_status: null, robots_decision: null, details: {} });
    line(1, ago(RETENTION_DAYS.run_logs + 5));
    line(2, ago(RETENTION_DAYS.run_logs - 5));
    expect((await run()).run_logs_removed).toBe(1);
    expect(store.runLog.map((l) => l.id)).toEqual([2]);
    expect(store.runs).toHaveLength(1); // the run itself stays
  });

  it("finished LinkedIn tasks older than 90 days go; open tasks and recent ones stay", async () => {
    const c = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, c);
    const oldDone = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: c, contact_id: contact.id, finished_at: ago(RETENTION_DAYS.linkedin_tasks + 1) });
    const oldFailed = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "FAILED", company_id: c, contact_id: contact.id, finished_at: ago(200) });
    const recentDone = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: c, contact_id: contact.id, finished_at: ago(RETENTION_DAYS.linkedin_tasks - 1) });
    const oldOpen = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: c, contact_id: contact.id, queued_at: ago(300) });
    const oldNeedsPerson = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "NEEDS_PERSON", company_id: c, contact_id: contact.id, finished_at: ago(300) });
    expect((await run()).linkedin_tasks_removed).toBe(2);
    expect(store.linkedinTasks.map((t) => t.id).sort()).toEqual([recentDone.id, oldOpen.id, oldNeedsPerson.id].sort());
    expect([oldDone.id, oldFailed.id].some((id) => store.linkedinTasks.some((t) => t.id === id))).toBe(false);
  });

  it("contacts not used for 12 months go with their tasks and replies; a used contact and a do-not-contact person stay", async () => {
    const c = await seedCompany(store, ORG);
    const created = ago(RETENTION_DAYS.unused_contacts + 30);
    const make = (o: Parameters<typeof seedContact>[3]) => {
      const k = seedContact(store, ORG, c, { changed_at: null, ...o });
      k.created_at = created;
      return k;
    };
    const unused = make({ name: "Unused Person", slug: "unused-person-1" });
    const withTask = make({ name: "Task Person", slug: "task-person-2" });
    const withReply = make({ name: "Reply Person", slug: "reply-person-3" });
    const requested = make({ name: "Request Person", slug: "request-person-4", last_request_at: ago(30) });
    const stopped = make({ name: "Stopped Person", slug: "stopped-person-5", do_not_contact: true });
    const fresh = seedContact(store, ORG, c, { name: "Fresh Person", slug: "fresh-person-6", changed_at: null });
    seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: c, contact_id: unused.id, queued_at: created, finished_at: created });
    reply(ORG, c, unused.id, created);
    seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: c, contact_id: withTask.id, queued_at: ago(20), finished_at: ago(20) });
    reply(ORG, c, withReply.id, ago(15));
    const result = await run();
    expect(result.contacts_removed).toBe(1);
    expect(store.linkedinContacts.map((k) => k.id).sort()).toEqual([withTask.id, withReply.id, requested.id, stopped.id, fresh.id].sort());
    expect(store.replies.some((r) => r.contact_id === unused.id)).toBe(false);
    expect(store.linkedinTasks.some((t) => t.contact_id === unused.id)).toBe(false);
    expect(store.replies.some((r) => r.contact_id === withReply.id)).toBe(true);
  });
});

describe("what it never removes", () => {
  it("keeps the suppression list, the client list, every company and the audit log", async () => {
    const c = await seedCompany(store, ORG);
    store.lists.push({ org_id: ORG, kind: "suppression", id: store.id("0a1a1a1a"), type: "domain", value: "no.example", reason: "asked", added_at: ago(900) });
    store.lists.push({ org_id: ORG, kind: "clients", id: store.id("0a1a1a1a"), type: "domain", value: "client.example", reason: null, added_at: ago(900) });
    await store.audit({ orgId: ORG, actor: ADMIN, action: "OLD_THING", details: { n: 1 } });
    await addFinding(ORG, c, OLD_FINDING);
    const lists = JSON.stringify(store.lists);
    const companies = store.companies.length;
    const audits = store.audits.length;
    await run();
    expect(JSON.stringify(store.lists)).toBe(lists);
    expect(store.companies).toHaveLength(companies);
    expect(store.audits.slice(0, audits)).toHaveLength(audits);
    expect(auditsOf(store, "OLD_THING")).toHaveLength(1);
  });

  it("writes one RETENTION_RUN audit row (counts only) when something was removed, and none when nothing was", async () => {
    const c = await seedCompany(store, ORG);
    expect(await run()).toEqual({ findings_removed: 0, drafts_removed: 0, run_logs_removed: 0, linkedin_tasks_removed: 0, contacts_removed: 0, cancelled_organizations_deleted: 0 });
    expect(auditsOf(store, "RETENTION_RUN")).toHaveLength(0);
    await addFinding(ORG, c, OLD_FINDING);
    await run();
    const rows = auditsOf(store, "RETENTION_RUN");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: null, actor: null });
    expect(rows[0].details).toMatchObject({ findings_removed: 1, failures: 0 });
  });
});

describe("bounded and idempotent", () => {
  it("removes at most one batch a run and a repeat run finds only what is left", async () => {
    const c = await seedCompany(store, ORG);
    for (let i = 0; i < RETENTION_BATCH + 50; i += 1) await addFinding(ORG, c, OLD_FINDING);
    expect((await run()).findings_removed).toBe(RETENTION_BATCH);
    expect((await run()).findings_removed).toBe(50);
    expect((await run()).findings_removed).toBe(0);
    expect(store.findings).toHaveLength(0);
  });

  it("the draft rule on its own: a draft kept for a live task or a child outside the set keeps its parents too", () => {
    const children = new Map([["a", ["b"]], ["b", ["c"]]]);
    expect(pickDeletableDrafts(["a", "b"], children, new Set())).toEqual([]); // c is outside the set: b stays, then a
    expect(pickDeletableDrafts(["a", "b", "c"], children, new Set())).toEqual(["a", "b", "c"]);
    expect(pickDeletableDrafts(["a", "b", "c"], children, new Set(["c"]))).toEqual([]);
  });
});

describe("deleting a cancelled organization", () => {
  it("does nothing before the date, and after it deletes the organization with ONE deletion record", async () => {
    const a = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, a);
    const d = seedDraft(store, ORG, a, { state: "EXPORTED" });
    seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: a, contact_id: contact.id, draft: d, finished_at: FRESH });
    reply(ORG, a, contact.id, FRESH);
    await addFinding(ORG, a, FRESH);
    store.lists.push({ org_id: ORG, kind: "suppression", id: store.id("0a1a1a1a"), type: "domain", value: "no.example", reason: null, added_at: FRESH });
    const b = await seedCompany(store, ORG_B, "B Clinics");
    const contactB = seedContact(store, ORG_B, b, { name: "Person B", slug: "person-b-9999" });
    await addFinding(ORG_B, b, FRESH);
    store.lists.push({ org_id: ORG_B, kind: "suppression", id: store.id("0a1a1a1a"), type: "domain", value: "no-b.example", reason: null, added_at: FRESH });

    setOrgDeleteAfterForTest(store, ORG, new Date(NOW.getTime() + DAY).toISOString()); // not yet
    expect((await run()).cancelled_organizations_deleted).toBe(0);
    expect(store.companies.some((c) => c.org_id === ORG)).toBe(true);
    expect(store.orgs.has(ORG)).toBe(true);

    setOrgDeleteAfterForTest(store, ORG, new Date(NOW.getTime() - 1000).toISOString()); // the 30 days are over
    expect((await run()).cancelled_organizations_deleted).toBe(1);
    const mine = (rows: { org_id: string }[]) => rows.filter((r) => r.org_id === ORG);
    expect(mine(store.companies as never)).toHaveLength(0);
    expect(mine(store.linkedinContacts)).toHaveLength(0);
    expect(mine(store.linkedinTasks)).toHaveLength(0);
    expect(mine(store.replies)).toHaveLength(0);
    expect(mine(store.drafts)).toHaveLength(0);
    expect(mine(store.findings as never)).toHaveLength(0);
    expect(mine(store.lists)).toHaveLength(0);
    expect(store.orgs.has(ORG)).toBe(false);

    // the other organization is whole
    expect(store.orgs.has(ORG_B)).toBe(true);
    expect(store.companies.some((c) => c.org_id === ORG_B)).toBe(true);
    expect(store.linkedinContacts.some((k) => k.id === contactB.id)).toBe(true);
    expect(store.findings.filter((f) => (f as unknown as { org_id: string }).org_id === ORG_B)).toHaveLength(1);
    expect(store.lists.filter((l) => l.org_id === ORG_B)).toHaveLength(1);

    // one record, with the id as text, no name; a repeat run adds none
    await run();
    const records = auditsOf(store, "ORG_DELETED");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ orgId: null, actor: null, targetType: "organization", targetId: ORG });
    expect(records[0].details).toEqual({ organization_id: ORG });
    expect(auditText(store)).not.toContain("Org A");
    expect(auditText(store)).not.toContain(CONTACT_NAME);
  });

  it("deletes the companies in batches: the organization stays, with no record yet, until the last batch", async () => {
    const first = await seedCompany(store, ORG);
    for (let i = 0; i < RETENTION_ORG_COMPANIES_PER_RUN; i += 1) {
      const clone = { ...store.companies.find((c) => c.id === first)!, id: store.id("cccccccc"), domain: `bulk-${i}.example` };
      store.companies.push(clone);
    }
    expect(store.companies.filter((c) => c.org_id === ORG)).toHaveLength(RETENTION_ORG_COMPANIES_PER_RUN + 1);
    setOrgDeleteAfterForTest(store, ORG, new Date(NOW.getTime() - 1000).toISOString());

    expect((await run()).cancelled_organizations_deleted).toBe(0);
    expect(store.companies.filter((c) => c.org_id === ORG)).toHaveLength(1);
    expect(store.orgs.has(ORG)).toBe(true);
    expect(auditsOf(store, "ORG_DELETED")).toHaveLength(0);

    expect((await run()).cancelled_organizations_deleted).toBe(1);
    expect(store.orgs.has(ORG)).toBe(false);
    expect(auditsOf(store, "ORG_DELETED")).toHaveLength(1);
    expect((await run()).cancelled_organizations_deleted).toBe(0);
    expect(auditsOf(store, "ORG_DELETED")).toHaveLength(1);
  });

  it("an organization whose cancellation was undone (no date) is never touched", async () => {
    const a = await seedCompany(store, ORG);
    setOrgDeleteAfterForTest(store, ORG, new Date(NOW.getTime() - 1000).toISOString());
    setOrgDeleteAfterForTest(store, ORG, null);
    await run();
    expect(store.companies.some((c) => c.id === a)).toBe(true);
    expect(store.orgs.has(ORG)).toBe(true);
  });
});

describe("how it is called", () => {
  it("the route needs the tick secret: 503 without one on the server, 401 for a wrong or missing header, 200 and counts only with the right one", async () => {
    const c = await seedCompany(store, ORG);
    await addFinding(ORG, c, OLD_FINDING);
    const call = (auth?: string) => postRetention(request("POST", undefined, "http://x/api/privacy/retention", auth ? { authorization: auth } : {}));
    vi.stubEnv("AUTOPILOT_TICK_SECRET", "");
    expect((await call(`Bearer ${SECRET}`)).status).toBe(503);
    vi.stubEnv("AUTOPILOT_TICK_SECRET", SECRET);
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong-secret-wrong-secret")).status).toBe(401);
    expect(store.findings).toHaveLength(1);
    // a signed-in person is not enough
    as(store, ADMIN);
    expect((await call()).status).toBe(401);
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(RetentionResult.parse(await res.json()).findings_removed).toBe(1);
    expect(logged()).not.toContain(SECRET);
    const bad = await call("Bearer nope-nope-nope-nope-1");
    expect(ApiErrorBody.parse(await bad.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("the Autopilot tick runs the job at most once an hour, and not for a run over one organization", async () => {
    const c = await seedCompany(store, ORG);
    await addFinding(ORG, c, OLD_FINDING);
    await runAutopilotTick(ORG); // one organization (the companion's claim): skipped
    expect(store.findings).toHaveLength(1);
    await runAutopilotTick();
    expect(store.findings).toHaveLength(0);
    await addFinding(ORG, c, OLD_FINDING);
    await runAutopilotTick(); // within the hour: skipped
    expect(store.findings).toHaveLength(1);
    expect(RETENTION_TICK_MIN_GAP_MS).toBe(3_600_000);
    resetRetentionTickMemory();
    await runAutopilotTick();
    expect(store.findings).toHaveLength(0);
  });
});

describe("a failing step", () => {
  it("logs its error kind only, never its message, and the other steps still run", async () => {
    const c = await seedCompany(store, ORG);
    await addFinding(ORG, c, OLD_FINDING);
    const contact = seedContact(store, ORG, c);
    seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: c, contact_id: contact.id, finished_at: ago(200) });
    store.retentionDeleteFindings = async () => {
      throw new Error(`database said: ${CONTACT_NAME} https://www.linkedin.com/in/secret`);
    };
    const result = await run();
    expect(result.findings_removed).toBe(0);
    expect(result.linkedin_tasks_removed).toBe(1);
    expect(logged()).toContain("Retention: the findings step failed (Error).");
    expect(logged()).not.toContain(CONTACT_NAME);
    expect(logged()).not.toContain("linkedin.com");
    expect(auditsOf(store, "RETENTION_RUN")[0].details).toMatchObject({ failures: 1, linkedin_tasks_removed: 1 });
    expect(auditText(store)).not.toContain(CONTACT_NAME);
  });
});
