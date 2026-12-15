/**
 * Helpers for the CR-015 (outreach workspace, phase A) live suites (WS-QA): tests/acceptance/CR015-*.test.ts and tests/security/rls-cr015.test.ts.
 * Written against lib/contracts/outreach.ts, project-docs/cr015-kickoff.md and project-docs/milestone-05b-outreach/milestone.md. It reuses the M5 helpers in
 * tests/support/m5.ts and changes none of them. No secret is read or printed here.
 *
 *  1. The gate (same switches as the M5 live suites: the app as a MOCK-AI production build, M5_READY=1) and the route wrappers.
 *  2. Seeding: a company with an EXPORTED draft (what a person copied out of the product), straight through the guarded harness.
 *  3. Database reads of `outreach_messages` and the audit log, and an INDEPENDENT oracle for the Home numbers (it never imports lib/domain/outreach.ts).
 *
 * The server's "today" is the UTC day (lib/server/outreach-service.ts, outreachToday), so `utcToday()` is too.
 */
import { createHash } from "node:crypto";
import { expect } from "vitest";
import { CampaignAddResult, CampaignDetail, CampaignList, CampaignView, type CampaignChannel } from "../../lib/contracts/campaign";
import { DashboardSummary } from "../../lib/contracts/dashboard";
import { DraftView, type DraftSegment } from "../../lib/contracts/draft";
import { NotificationList, NotificationReadResult, type NotificationItem } from "../../lib/contracts/notifications";
import { CompanyOutreach, OutreachList, OutreachMessageView, type OutreachChannel, type OutreachFilter, type OutreachOutcome } from "../../lib/contracts/outreach";
import type { FactKey } from "../fixtures/drafts";
import { expectOk } from "./assertions";
import {
  draftTexts, m5SkipReason, seedDraft, seedFinding, seedScenario, storedEvidenceOf, uniqueDomain, type AuditRow, type M5World, type Scenario,
} from "./m5";
import { prdFacts, cleanSegments } from "../fixtures/drafts";
import type { Harness, HttpResult, TestClient } from "./supabase";

// ---------------------------------------------------------------------------------------------------------------------
// Part 1: gate, dates, routes
// ---------------------------------------------------------------------------------------------------------------------

/** The CR-015 live suites run in the same mode as the M5 live suites (mock AI server, M5_READY=1) and need the `outreach_messages` migrations applied. */
export const cr015SkipReason = (needsApp = true, env: Record<string, string | undefined> = process.env): string | null => m5SkipReason(needsApp, env);

export const NO_SUCH_UUID = "00000000-0000-4000-8000-000000000000";

/** The server's day: UTC, as YYYY-MM-DD. */
export const utcToday = (): string => new Date().toISOString().slice(0, 10);
/** `isoDate` plus `n` days (negative for earlier), as YYYY-MM-DD, computed here and not by the product. */
export function addDaysIso(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const markSentRaw = (c: TestClient, draftId: string, body: unknown = { channel: "email" }): Promise<HttpResult> => c.app("POST", `/api/drafts/${draftId}/sent`, body);
export const setOutcomeRaw = (c: TestClient, id: string, outcome: unknown): Promise<HttpResult> => c.app("PUT", `/api/outreach/${id}/outcome`, { outcome });
export const setFollowUpRaw = (c: TestClient, id: string, followUpOn: unknown): Promise<HttpResult> => c.app("PUT", `/api/outreach/${id}/follow-up`, { follow_up_on: followUpOn });
export const listOutreachRaw = (c: TestClient, filter?: string): Promise<HttpResult> => c.app("GET", `/api/outreach${filter === undefined ? "" : `?filter=${filter}`}`);
export const companyOutreachRaw = (c: TestClient, companyId: string): Promise<HttpResult> => c.app("GET", `/api/companies/${companyId}/outreach`);
export const summaryRaw = (c: TestClient): Promise<HttpResult> => c.app("GET", "/api/dashboard/summary");

/** POST /sent: 201 and the message as the contract says. */
export async function markSent(c: TestClient, draftId: string, body: { channel: OutreachChannel; sent_on?: string; follow_up_on?: string | null } = { channel: "email" }): Promise<OutreachMessageView> {
  const res = await markSentRaw(c, draftId, body);
  expect(res.status, `mark as sent answers 201 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(201);
  return OutreachMessageView.parse(res.json);
}
/** PUT outcome: 200 and the message. */
export async function setOutcome(c: TestClient, id: string, outcome: OutreachOutcome | null): Promise<OutreachMessageView> {
  const res = await setOutcomeRaw(c, id, outcome);
  expect(res.status, `set outcome ${String(outcome)} answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return OutreachMessageView.parse(res.json);
}
/** PUT follow-up: 200 and the message. */
export async function setFollowUp(c: TestClient, id: string, followUpOn: string | null): Promise<OutreachMessageView> {
  const res = await setFollowUpRaw(c, id, followUpOn);
  expect(res.status, `set follow-up ${String(followUpOn)} answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return OutreachMessageView.parse(res.json);
}
export async function listOutreach(c: TestClient, filter?: OutreachFilter): Promise<OutreachList> {
  const res = await listOutreachRaw(c, filter);
  expectOk(res);
  return OutreachList.parse(res.json);
}
export async function companyOutreach(c: TestClient, companyId: string): Promise<CompanyOutreach> {
  const res = await companyOutreachRaw(c, companyId);
  expectOk(res);
  return CompanyOutreach.parse(res.json);
}
export async function getSummary(c: TestClient): Promise<DashboardSummary> {
  const res = await summaryRaw(c);
  expectOk(res);
  return DashboardSummary.parse(res.json);
}
export async function getDraftView(c: TestClient, id: string): Promise<DraftView> {
  const res = await c.app("GET", `/api/drafts/${id}`);
  expectOk(res);
  return DraftView.parse(res.json);
}

/** A request without any session (no bearer token, no cookie). */
export function anonymous(appBase: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${appBase}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 2: seeding
// ---------------------------------------------------------------------------------------------------------------------

const TWO_FACTS: FactKey[] = ["leeds", "careers"];

/**
 * A researched company with a clean draft in the state EXPORTED (the draft was approved and then copied out by a person), made through the guarded harness the way
 * the M5 suites make one: the draft is inserted ready and moved by the legal steps (the drafts guard checks each move). The approver is the world's Reviewer.
 */
export function seedExported(w: M5World, o: { name?: string; domain?: string; country?: string; status?: string } = {}): Promise<Scenario> {
  return seedScenario(w, { name: o.name, domain: o.domain, country: o.country, status: o.status, keys: TWO_FACTS, draft: { state: "EXPORTED", approvedBy: w.reviewer.user.id } });
}

/** The same, in the state `state` (DRAFT_READY, APPROVED, REJECTED): a draft that cannot be marked as sent. */
export function seedInState(w: M5World, state: "DRAFT_READY" | "APPROVED" | "REJECTED", o: { name?: string } = {}): Promise<Scenario> {
  return seedScenario(w, { name: o.name, keys: TWO_FACTS, draft: { state, approvedBy: state === "APPROVED" ? w.reviewer.user.id : undefined } });
}

/** A second EXPORTED draft (version `version`) for a company that already has one: a company can have more than one sent message. */
export async function seedExportedOn(w: M5World, companyId: string, version: number): Promise<string> {
  const facts = prdFacts();
  const ids = { leeds: await seedFinding(w, companyId, facts.leeds), careers: await seedFinding(w, companyId, facts.careers) };
  return seedDraft(w, {
    companyId,
    subject: "A note about your Leeds site",
    segments: cleanSegments(ids, w.sender || "Clear, fast websites for new logistics sites"),
    evidence: [storedEvidenceOf(ids.leeds, facts.leeds), storedEvidenceOf(ids.careers, facts.careers)],
    state: "EXPORTED",
    version,
    approvedBy: w.reviewer.user.id,
  });
}

/** Move a company to another status with the secret key (a test fixture step: a suppression or a client record placed after a message was sent). */
export async function setCompanyStatus(w: Pick<M5World, "h" | "org">, companyId: string, status: string): Promise<void> {
  const r = await w.h.service("PATCH", `/companies?org_id=eq.${w.org.id}&id=eq.${companyId}`, { status });
  if (r.status >= 300) throw new Error(`setCompanyStatus ${status}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

export const uniqueName = (tag: string): string => `${tag} ${uniqueDomain("n").split(".")[0]}`;

// ---------------------------------------------------------------------------------------------------------------------
// Part 3: database reads and the independent oracle
// ---------------------------------------------------------------------------------------------------------------------

export interface DbOutreach {
  id: string;
  org_id: string;
  company_id: string;
  draft_id: string;
  channel: string;
  sent_on: string;
  sent_by: string | null;
  outcome: string | null;
  outcome_at: string | null;
  outcome_by: string | null;
  follow_up_on: string | null;
  campaign_id: string | null;
  created_at: string;
}

/** Every sent message of an organization, oldest first (secret key; bypasses the table's deny-by-default). */
export const dbOutreach = (h: Harness, orgId: string, extra = ""): Promise<DbOutreach[]> =>
  h.readAdmin<DbOutreach>("outreach_messages", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export const dbOutreachByDraft = (h: Harness, orgId: string, draftId: string): Promise<DbOutreach[]> => dbOutreach(h, orgId, `&draft_id=eq.${draftId}`);
export const dbOutreachById = async (h: Harness, orgId: string, id: string): Promise<DbOutreach> => {
  const rows = await dbOutreach(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`outreach message ${id} not found in organization ${orgId}`);
  return rows[0];
};

export const CR015_AUDIT_ACTION_LIST = ["OUTREACH_MARKED_SENT", "OUTREACH_OUTCOME_SET", "OUTREACH_FOLLOW_UP_SET"] as const;
/** The three CR-015 audit actions of an organization, oldest first. */
export const outreachAuditRows = (h: Harness, orgId: string): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=in.(${CR015_AUDIT_ACTION_LIST.join(",")})&order=id.asc`);
export const auditCount = async (h: Harness, orgId: string, action: string): Promise<number> => (await h.auditEvents(orgId, action)).length;

/** The keys an outreach audit row may hold (ids, the channel, the outcome and its previous value, dates): nothing else. */
export const OUTREACH_AUDIT_KEYS: ReadonlySet<string> = new Set(["draft_id", "company_id", "channel", "sent_on", "follow_up_on", "previous_outcome", "outcome", "follow_up_cleared", "previous_follow_up_on"]);
export const detailKeys = (r: AuditRow): string[] => Object.keys((r.details ?? {}) as Record<string, unknown>);

/** Statuses of a company that is not a lead (suppressed, an existing client, a duplicate): written out here, not imported. */
const NOT_LEAD = ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];

export interface ExpectedNumbers { leads_total: number; contacted: number; replied: number; meetings: number; follow_ups_due: number }

/**
 * The Home numbers (kickoff decision 10) counted from the TABLES with the secret key: leads_total = the organization's companies that are not suppressed, not
 * existing clients and not duplicates (a company on hold is still a lead); contacted = companies with at least one sent message; replied = companies with a
 * message whose outcome is REPLIED or MEETING; meetings = companies with a MEETING; follow_ups_due = messages with no outcome and a follow-up date that is today or
 * earlier. A company counts once. Never read from the audit log.
 */
export async function expectedNumbers(h: Harness, orgId: string, today = utcToday()): Promise<ExpectedNumbers> {
  const companies = await h.readAdmin<{ id: string; status: string }>("companies", `select=id,status&org_id=eq.${orgId}`);
  const msgs = await dbOutreach(h, orgId);
  const companiesWith = (pick: (m: DbOutreach) => boolean): number => new Set(msgs.filter(pick).map((m) => m.company_id)).size;
  return {
    leads_total: companies.filter((c) => !NOT_LEAD.includes(c.status)).length,
    contacted: companiesWith(() => true),
    replied: companiesWith((m) => m.outcome === "REPLIED" || m.outcome === "MEETING"),
    meetings: companiesWith((m) => m.outcome === "MEETING"),
    follow_ups_due: msgs.filter((m) => m.outcome === null && m.follow_up_on !== null && m.follow_up_on <= today).length,
  };
}

/** The reply rate in percent (one decimal) or null when nobody was contacted: replied divided by contacted. */
export const replyRateOf = (n: Pick<ExpectedNumbers, "contacted" | "replied">): number | null => (n.contacted <= 0 ? null : Math.round((n.replied / n.contacted) * 1000) / 10);

/**
 * Run `fn` over `items` a few at a time (default 3), keeping the order of the results. Seeding a dozen companies all at once made the first live run of CR015-A06 fail with a
 * 10 second connect timeout to the cloud database (a test fault, not a product fault), so setup is bounded.
 */
export async function inBatches<T, R>(items: readonly T[], fn: (item: T, index: number) => Promise<R>, size = 3): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map((item, k) => fn(item, i + k)))));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 4 (phase B, WS-QA): the bell's follow-up reminders. Helpers ADDED for tests/acceptance/CR015-B01.test.ts; none of the parts above changed.
// The bell (`follow_up_due`, lib/contracts/notifications.ts) is read through the real routes; the independent oracle counts the same set from the table.
// ---------------------------------------------------------------------------------------------------------------------

/** One `follow_up_due` bell item as the contract defines it. */
export type FollowUpDueItem = Extract<NotificationItem, { kind: "follow_up_due" }>;

/** The bell's key for a sent message (`follow_up_due:<outreach_messages.id>`). */
export const followUpKey = (outreachId: string): string => `follow_up_due:${outreachId}`;

export const bellRaw = (c: TestClient, query = ""): Promise<HttpResult> => c.app("GET", `/api/notifications${query}`);
/** GET /api/notifications with the page limit at its maximum (50) unless a query is given; the answer is parsed with the contract. */
export async function bellList(c: TestClient, query = "?limit=50"): Promise<NotificationList> {
  const res = await bellRaw(c, query);
  expectOk(res);
  return NotificationList.parse(res.json);
}
/** The follow-up reminders of a bell answer, in the order the bell gave them. */
export const remindersOf = (l: NotificationList): FollowUpDueItem[] => l.notifications.filter((i): i is FollowUpDueItem => i.kind === "follow_up_due");
export const markReadRaw = (c: TestClient, keys: unknown): Promise<HttpResult> => c.app("POST", "/api/notifications/read", { keys });
export const readAllRaw = (c: TestClient, body: unknown = {}): Promise<HttpResult> => c.app("POST", "/api/notifications/read-all", body);
export async function markRead(c: TestClient, keys: string[]): Promise<NotificationReadResult> {
  const res = await markReadRaw(c, keys);
  expect(res.status, `mark as read answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return NotificationReadResult.parse(res.json);
}
export async function readAll(c: TestClient): Promise<NotificationReadResult> {
  const res = await readAllRaw(c);
  expect(res.status, `read-all answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return NotificationReadResult.parse(res.json);
}

export interface DbReadMark { user_id: string; event_key: string; event_at: string; read_at: string }
/** The read marks stored for an organization (secret key), optionally of one person, by key. */
export const dbReadMarks = (h: Harness, orgId: string, userId?: string): Promise<DbReadMark[]> =>
  h.readAdmin<DbReadMark>("notification_reads", `select=user_id,event_key,event_at,read_at&org_id=eq.${orgId}${userId ? `&user_id=eq.${userId}` : ""}&order=event_key.asc,user_id.asc`);
export const dbCursors = (h: Harness, orgId: string): Promise<{ user_id: string; read_all_at: string }[]> =>
  h.readAdmin("notification_cursors", `select=user_id,read_all_at&org_id=eq.${orgId}&order=user_id.asc`);

/**
 * A message that a person marked as sent (through the real route, as the world's Reviewer unless `by` is given) on a company with an EXPORTED draft seeded through the guarded
 * helpers. `follow_up_on` is sent only when given (`null` is sent as an explicit "no reminder").
 */
export interface SentSeed { name: string; companyId: string; draftId: string; msg: OutreachMessageView }
export async function seedSent(w: M5World, o: { name?: string; channel?: OutreachChannel; sent_on?: string; follow_up_on?: string | null; by?: TestClient } = {}): Promise<SentSeed> {
  const s = await seedExported(w, { name: o.name ?? uniqueName("B01 Freight") });
  const body: { channel: OutreachChannel; sent_on?: string; follow_up_on?: string | null } = { channel: o.channel ?? "email" };
  if (o.sent_on !== undefined) body.sent_on = o.sent_on;
  if (o.follow_up_on !== undefined) body.follow_up_on = o.follow_up_on;
  const msg = await markSent(o.by ?? w.reviewer, s.draftId!, body);
  return { name: s.name, companyId: s.companyId, draftId: s.draftId!, msg };
}

export interface ExpectedReminder { id: string; company_id: string; company_name: string; channel: string; follow_up_on: string }

/**
 * The reminders the bell must show for an organization, counted from the TABLES with the secret key (an independent oracle: it never imports lib/domain): a message with no outcome and a
 * follow-up date that is today or earlier and inside the bell's 30-day window. The window's first day depends on the hour of the call (its start is now minus 30 days), so the oracle
 * keeps to the 29 days that are always inside it; no live suite creates an older date (a follow-up date cannot be in the past through the routes). Newest date first.
 */
export async function expectedReminders(h: Harness, orgId: string, today = utcToday()): Promise<ExpectedReminder[]> {
  const companies = await h.readAdmin<{ id: string; name: string }>("companies", `select=id,name&org_id=eq.${orgId}`);
  const nameOf = new Map(companies.map((c) => [c.id, c.name]));
  const earliest = addDaysIso(today, -29);
  return (await dbOutreach(h, orgId))
    .filter((m) => m.outcome === null && m.follow_up_on !== null && m.follow_up_on <= today && m.follow_up_on >= earliest)
    .map((m) => ({ id: m.id, company_id: m.company_id, company_name: nameOf.get(m.company_id) ?? "", channel: m.channel, follow_up_on: m.follow_up_on as string }))
    .sort((a, b) => b.follow_up_on.localeCompare(a.follow_up_on) || b.id.localeCompare(a.id));
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 5 (phase C, WS-QA): campaigns. Helpers ADDED for tests/acceptance/CR015-C01.test.ts, CR015-C02.test.ts and tests/security/rls-cr015-campaigns.test.ts; none of the parts above
// changed. Written against lib/contracts/campaign.ts and the two campaign migrations (20261215070000 tables, 20261215090000 guards). The typed route wrappers parse the answer
// with the contract and check status and `Cache-Control: no-store`; the `...Raw` ones return the HttpResult as it is. The oracle (`funnelFromRows`, `expectedFunnel`) never imports
// lib/domain/campaign.ts: the definitions of the contract are written out here once more.
// ---------------------------------------------------------------------------------------------------------------------

/** The answer is never cached (every route of the product says so, errors included). */
export function expectNoStore(res: HttpResult, label = "answer"): void {
  expect(res.headers.get("cache-control") ?? "", `${label}: Cache-Control is no-store (HTTP ${res.status})`).toMatch(/no-store/);
}

export const listCampaignsRaw = (c: TestClient, status?: string): Promise<HttpResult> =>
  c.app("GET", `/api/campaigns${status === undefined ? "" : `?status=${encodeURIComponent(status)}`}`);
export const createCampaignRaw = (c: TestClient, body: unknown): Promise<HttpResult> => c.app("POST", "/api/campaigns", body);
export const getCampaignRaw = (c: TestClient, id: string): Promise<HttpResult> => c.app("GET", `/api/campaigns/${id}`);
export const patchCampaignRaw = (c: TestClient, id: string, body: unknown): Promise<HttpResult> => c.app("PATCH", `/api/campaigns/${id}`, body);
/** POST /api/campaigns/[id]/companies with the body as given (a test may send a body the contract refuses). */
export const postCampaignCompaniesRaw = (c: TestClient, id: string, body: unknown): Promise<HttpResult> => c.app("POST", `/api/campaigns/${id}/companies`, body);
export const addToCampaignRaw = (c: TestClient, id: string, companyIds: unknown): Promise<HttpResult> => postCampaignCompaniesRaw(c, id, { company_ids: companyIds });
export const removeFromCampaignRaw = (c: TestClient, id: string, companyId: string): Promise<HttpResult> => c.app("DELETE", `/api/campaigns/${id}/companies/${companyId}`);
/** GET /api/outreach limited to one campaign, optionally with a filter. */
export const listOutreachInCampaignRaw = (c: TestClient, campaignId: string, filter?: string): Promise<HttpResult> =>
  c.app("GET", `/api/outreach?campaign_id=${encodeURIComponent(campaignId)}${filter === undefined ? "" : `&filter=${filter}`}`);

function expectStatus(res: HttpResult, status: number, what: string): void {
  expect(res.status, `${what} answers ${status} (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(status);
  expectNoStore(res, what);
}

/** POST /api/campaigns: 201 and the campaign. */
export async function createCampaign(c: TestClient, name: string, channel: CampaignChannel = "email"): Promise<CampaignView> {
  const res = await createCampaignRaw(c, { name, channel });
  expectStatus(res, 201, `create campaign "${name}"`);
  return CampaignView.parse(res.json);
}
/** GET /api/campaigns?status=: 200 and the list (the default filter is the active campaigns). */
export async function listCampaigns(c: TestClient, status?: "active" | "archived" | "all"): Promise<CampaignList> {
  const res = await listCampaignsRaw(c, status);
  expectStatus(res, 200, `list campaigns ${status ?? "(default)"}`);
  return CampaignList.parse(res.json);
}
/** GET /api/campaigns/[id]: 200 and the detail. */
export async function getCampaign(c: TestClient, id: string): Promise<CampaignDetail> {
  const res = await getCampaignRaw(c, id);
  expectStatus(res, 200, `get campaign ${id}`);
  return CampaignDetail.parse(res.json);
}
/** PATCH /api/campaigns/[id]: 200 and the campaign. */
export async function patchCampaign(c: TestClient, id: string, body: { name?: string; channel?: CampaignChannel; status?: "ARCHIVED" }): Promise<CampaignView> {
  const res = await patchCampaignRaw(c, id, body);
  expectStatus(res, 200, `patch campaign ${id} ${JSON.stringify(body)}`);
  return CampaignView.parse(res.json);
}
/** POST /api/campaigns/[id]/companies: 200 and the result. */
export async function addToCampaign(c: TestClient, id: string, companyIds: string[]): Promise<CampaignAddResult> {
  const res = await addToCampaignRaw(c, id, companyIds);
  expectStatus(res, 200, `add ${companyIds.length} companies to campaign ${id}`);
  return CampaignAddResult.parse(res.json);
}
/** DELETE /api/campaigns/[id]/companies/[companyId]: 200 and the campaign after the change. */
export async function removeFromCampaign(c: TestClient, id: string, companyId: string): Promise<CampaignView> {
  const res = await removeFromCampaignRaw(c, id, companyId);
  expectStatus(res, 200, `remove company ${companyId} from campaign ${id}`);
  return CampaignView.parse(res.json);
}
/** GET /api/outreach?campaign_id=: 200 and the list limited to that campaign (`counts` stay for the whole organization). */
export async function listOutreachInCampaign(c: TestClient, campaignId: string, filter?: OutreachFilter): Promise<OutreachList> {
  const res = await listOutreachInCampaignRaw(c, campaignId, filter);
  expectStatus(res, 200, `list outreach in campaign ${campaignId}`);
  return OutreachList.parse(res.json);
}

// ---- seeding ----

/**
 * A draft in the state `state` for a company that already exists (a first draft by default: version 1), made the way `seedExportedOn` makes an EXPORTED one: two findings and the
 * clean draft that cites them, inserted ready and moved by the legal steps of the guarded harness. DRAFT_READY, APPROVED, EXPORTED and REJECTED are the states the funnel tells apart.
 * The approver of APPROVED and EXPORTED is the world's Reviewer.
 */
export async function seedDraftOn(w: M5World, companyId: string, o: { state: "DRAFT_READY" | "APPROVED" | "EXPORTED" | "REJECTED"; version?: number }): Promise<string> {
  const facts = prdFacts();
  const ids = { leeds: await seedFinding(w, companyId, facts.leeds), careers: await seedFinding(w, companyId, facts.careers) };
  return seedDraft(w, {
    companyId,
    subject: "A note about your Leeds site",
    segments: cleanSegments(ids, w.sender || "Clear, fast websites for new logistics sites"),
    evidence: [storedEvidenceOf(ids.leeds, facts.leeds), storedEvidenceOf(ids.careers, facts.careers)],
    state: o.state,
    version: o.version ?? 1,
    approvedBy: o.state === "APPROVED" || o.state === "EXPORTED" ? w.reviewer.user.id : undefined,
  });
}

// ---- database reads (secret key) ----

export interface DbCampaign {
  id: string;
  org_id: string;
  name: string;
  channel: string;
  status: string;
  created_by: string | null;
  created_at: string;
  archived_at: string | null;
}
export interface DbMember {
  id: string;
  org_id: string;
  campaign_id: string;
  company_id: string;
  added_by: string | null;
  added_at: string;
  removed_at: string | null;
  removed_by: string | null;
  active: boolean;
}

/** Every campaign of an organization, oldest first (secret key; bypasses the table's deny-by-default). */
export const dbCampaigns = (h: Harness, orgId: string, extra = ""): Promise<DbCampaign[]> =>
  h.readAdmin<DbCampaign>("campaigns", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export const dbCampaignById = async (h: Harness, orgId: string, id: string): Promise<DbCampaign> => {
  const rows = await dbCampaigns(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`campaign ${id} not found in organization ${orgId}`);
  return rows[0];
};
/** Every membership row (current and removed) of an organization, oldest first. */
export const dbMembers = (h: Harness, orgId: string, extra = ""): Promise<DbMember[]> =>
  h.readAdmin<DbMember>("campaign_companies", `select=*&org_id=eq.${orgId}${extra}&order=added_at.asc,id.asc`);
/** The CURRENT members of a campaign (added and not removed; a member of an archived campaign is still current). */
export const dbCurrentMembers = (h: Harness, orgId: string, campaignId: string): Promise<DbMember[]> => dbMembers(h, orgId, `&campaign_id=eq.${campaignId}&removed_at=is.null`);
/** Every membership row of one company, in any campaign. */
export const dbMembersOfCompany = (h: Harness, orgId: string, companyId: string): Promise<DbMember[]> => dbMembers(h, orgId, `&company_id=eq.${companyId}`);

export const CAMPAIGN_AUDIT_ACTION_LIST = ["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"] as const;
/** The four campaign audit actions of an organization, oldest first. */
export const campaignAuditRows = (h: Harness, orgId: string): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=in.(${CAMPAIGN_AUDIT_ACTION_LIST.join(",")})&order=id.asc`);
/** Every audit row of an organization (any action), oldest first: for the "no name anywhere" sweeps. */
export const allAuditRows = (h: Harness, orgId: string): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&order=id.asc`);
/** The keys a campaign audit row may hold: ids, counts and what changed (never a name). */
export const CAMPAIGN_AUDIT_KEYS: ReadonlySet<string> = new Set(["channel", "previous_channel", "name_changed", "archived", "companies_freed", "count", "company_ids"]);

/**
 * A fingerprint of everything that a campaign must never touch: per table the number of rows and a digest of the rows themselves (research runs and their log, findings, drafts and
 * their scores, companies, sent messages, usage counters, scores). Two equal fingerprints mean nothing was started, written or changed in those tables (FR-CMP-3).
 */
export const UNTOUCHED_BY_CAMPAIGNS = ["research_runs", "run_log_entries", "findings", "scores", "drafts", "draft_persona_scores", "companies", "outreach_messages", "usage_counters"] as const;
export async function worldFingerprint(h: Harness, orgId: string): Promise<Record<string, { rows: number; digest: string }>> {
  const out: Record<string, { rows: number; digest: string }> = {};
  for (const table of UNTOUCHED_BY_CAMPAIGNS) {
    const rows = (await h.readAdmin<Record<string, unknown>>(table, `select=*&org_id=eq.${orgId}`)).map((r) => JSON.stringify(r)).sort();
    out[table] = { rows: rows.length, digest: createHash("sha256").update(rows.join("\n")).digest("hex") };
  }
  return out;
}

// ---- the independent oracle for the funnel (contract: lib/contracts/campaign.ts, "Funnel") ----

export interface ExpectedFunnel { companies: number; researched: number; draft_ready: number; approved: number; sent: number; replied: number; meetings: number; follow_ups_due: number }
export interface FunnelCompanyRow { id: string; status: string }
export interface FunnelDraftRow { company_id: string; state: string }
export interface FunnelMessageRow { company_id: string; outcome: string | null; follow_up_on: string | null }

/**
 * The funnel from plain rows, written out from the contract and not from the product: `companies` = the current members; `researched` = members whose company status is RESEARCHED, or
 * that have a draft in ANY state, or a message sent in this campaign; `draft_ready` = members with a draft in DRAFT_READY, EDITED, APPROVED or EXPORTED, or a message sent in this campaign;
 * `approved` = members with a draft in APPROVED or EXPORTED, or a message sent in this campaign; `sent` = companies with a message whose campaign_id is this campaign (a removed company
 * still counts); `replied` = of those, outcome REPLIED or MEETING; `meetings` = MEETING; `follow_ups_due` = messages of this campaign with no outcome and a follow-up date that is today or earlier.
 */
export function funnelFromRows(a: { memberIds: readonly string[]; companies: readonly FunnelCompanyRow[]; drafts: readonly FunnelDraftRow[]; messages: readonly FunnelMessageRow[]; today: string }): ExpectedFunnel {
  const members = new Set(a.memberIds);
  const statusOf = new Map(a.companies.map((c) => [c.id, c.status]));
  const draftStates = new Map<string, Set<string>>();
  for (const d of a.drafts) {
    if (!members.has(d.company_id)) continue;
    draftStates.set(d.company_id, (draftStates.get(d.company_id) ?? new Set<string>()).add(d.state));
  }
  const sent = new Set(a.messages.map((m) => m.company_id));
  const withOutcome = (...outcomes: string[]): number => new Set(a.messages.filter((m) => m.outcome !== null && outcomes.includes(m.outcome)).map((m) => m.company_id)).size;
  const has = (id: string, ...states: string[]): boolean => states.some((s) => draftStates.get(id)?.has(s));
  let researched = 0;
  let draftReady = 0;
  let approved = 0;
  for (const id of members) {
    const anyDraft = (draftStates.get(id)?.size ?? 0) > 0;
    if (sent.has(id) || statusOf.get(id) === "RESEARCHED" || anyDraft) researched += 1;
    if (sent.has(id) || has(id, "DRAFT_READY", "EDITED", "APPROVED", "EXPORTED")) draftReady += 1;
    if (sent.has(id) || has(id, "APPROVED", "EXPORTED")) approved += 1;
  }
  return {
    companies: members.size,
    researched,
    draft_ready: draftReady,
    approved,
    sent: sent.size,
    replied: withOutcome("REPLIED", "MEETING"),
    meetings: withOutcome("MEETING"),
    follow_ups_due: a.messages.filter((m) => m.outcome === null && m.follow_up_on !== null && m.follow_up_on <= a.today).length,
  };
}

/** Rows of `table` whose `column` is one of `ids`, read in pieces of 40 so the address of the request stays short. */
async function readWhereIn<T>(h: Harness, table: string, select: string, orgId: string, column: string, ids: readonly string[], extra = ""): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 40) out.push(...(await h.readAdmin<T>(table, `select=${select}&org_id=eq.${orgId}&${column}=in.(${ids.slice(i, i + 40).join(",")})${extra}`)));
  return out;
}

/** The funnel of a campaign counted from the TABLES with the secret key: current members, their companies and drafts, and the messages whose campaign_id is this campaign. Never the audit log. */
export async function expectedFunnel(h: Harness, orgId: string, campaignId: string, today = utcToday()): Promise<ExpectedFunnel> {
  const memberIds = [...new Set((await dbCurrentMembers(h, orgId, campaignId)).map((m) => m.company_id))];
  const [companies, drafts, messages] = await Promise.all([
    readWhereIn<FunnelCompanyRow>(h, "companies", "id,status", orgId, "id", memberIds),
    readWhereIn<FunnelDraftRow>(h, "drafts", "company_id,state", orgId, "company_id", memberIds, "&sequence=eq.1"), // phase D (design D3): the funnel counts a company once, by its FIRST message; a follow-up draft is not a second company
    dbOutreach(h, orgId, `&campaign_id=eq.${campaignId}`),
  ]);
  return funnelFromRows({ memberIds, companies, drafts, messages, today });
}

// ---- bulk seeding of plain companies (phase C) ----

export interface SeededCompany { id: string; name: string; domain: string }

/**
 * `n` plain companies for a campaign to hold, written with ONE secret-key request per 250 rows (the same columns `seedCompany` writes; the harness refuses an organization it does not
 * track). They have no draft, no finding and no run. Default status RESEARCHED. The names carry `tag` and a number, the domains are unique in the run.
 */
export async function seedCompaniesBulk(w: Pick<M5World, "h" | "org" | "icp">, n: number, o: { status?: string; tag?: string } = {}): Promise<SeededCompany[]> {
  if (!w.h.trackedOrgIds().includes(w.org.id)) throw new Error(`seedCompaniesBulk: organization ${w.org.id} is not a tracked test organization`);
  const tag = o.tag ?? "QA";
  const rows = Array.from({ length: n }, (_, i) => {
    const domain = uniqueDomain("cmp");
    return { domain, name: `${tag} ${i + 1} ${domain.split(".")[0]} Ltd` };
  });
  const out: SeededCompany[] = [];
  for (let i = 0; i < rows.length; i += 250) {
    const piece = rows.slice(i, i + 250);
    const r = await w.h.service(
      "POST",
      "/companies",
      piece.map((c) => ({
        org_id: w.org.id, name: c.name, domain_normalized: c.domain, country: "GB", source_of_record: "Own CRM export", collected_on: "2026-10-01", status: o.status ?? "RESEARCHED", icp_version: w.icp.version,
      })),
      "return=representation",
    );
    if (r.status !== 201 || !Array.isArray(r.json)) throw new Error(`seedCompaniesBulk: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    const byDomain = new Map((r.json as { id: string; domain_normalized: string }[]).map((x) => [x.domain_normalized, x.id]));
    for (const c of piece) {
      const id = byDomain.get(c.domain);
      if (!id) throw new Error(`seedCompaniesBulk: no row came back for ${c.domain}`);
      out.push({ id, name: c.name, domain: c.domain });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 6 (phase D, WS-QA): the AI-written follow-up message. Helpers ADDED for tests/acceptance/CR015-D01.test.ts, CR015-D02.test.ts and tests/security/rls-cr015-followup.test.ts;
// nothing above changed except ONE line of the funnel oracle (`expectedFunnel` now reads the drafts with `sequence=eq.1`, design D3). Written against lib/contracts/followup.ts, the two
// phase D migrations (20261215110000 columns and keys, 20261215130000 guard) and the mock's follow-up modes (lib/ai/draft-mock.ts: the domain picks the mode). The mock domains are
// written out here once more (an independent copy, not imported from the product).
// ---------------------------------------------------------------------------------------------------------------------

/** POST /api/drafts/follow-up with the outreach id as given (a test may send a value the contract refuses). */
export const followUpRaw = (c: TestClient, outreachId: unknown): Promise<HttpResult> => c.app("POST", "/api/drafts/follow-up", { outreach_id: outreachId });
/** The same with the body as given. */
export const followUpBodyRaw = (c: TestClient, body: unknown): Promise<HttpResult> => c.app("POST", "/api/drafts/follow-up", body);
/** POST /api/drafts/follow-up: 201 (mock AI: the join answers the draft itself), `Cache-Control: no-store`, and the DraftView of the contract. */
export async function requestFollowUp(c: TestClient, outreachId: string): Promise<DraftView> {
  const res = await followUpRaw(c, outreachId);
  expectStatus(res, 201, `request a follow-up for ${outreachId}`);
  return DraftView.parse(res.json);
}

/** The mock's follow-up modes by company domain (a sub-domain and a `www.` prefix count): `call` fails V7 on both attempts, `once` fails V7 first and passes on the retry, `number` fails V3 on both. */
export const FOLLOWUP_MOCK = { call: "followupcall.example", once: "followuponce.example", number: "followupnumber.example" } as const;
/** A domain nobody used in this run that makes the mock write the follow-up in the given mode (the gate refuses two companies on one domain, so a unique sub-domain is put in front). */
export const followUpDomain = (mode: keyof typeof FOLLOWUP_MOCK): string => `${uniqueDomain("fu").replace(/\.example$/, "")}.${FOLLOWUP_MOCK[mode]}`;

/** One draft row with the phase D columns (secret key). `DbDraft` of tests/support/m5.ts predates them and is left as it is. */
export interface DbChainDraft {
  id: string;
  org_id: string;
  company_id: string;
  sequence: number;
  parent_draft_id: string | null;
  version: number;
  state: string;
  subject: string | null;
  segments: DraftSegment[];
  evidence: { fact_id: string; claim: string; snippet?: string }[];
  validator_result: { passed: boolean; failures: { rule: string }[] } | null;
  requested_by: string | null;
  approved_by: string | null;
  exported_at: string | null;
  created_at: string;
}
const CHAIN_COLUMNS = "id,org_id,company_id,sequence,parent_draft_id,version,state,subject,segments,evidence,validator_result,requested_by,approved_by,exported_at,created_at";
/** Every draft row of a company, first messages before follow-ups, oldest version first. */
export const dbChain = (h: Harness, orgId: string, companyId: string): Promise<DbChainDraft[]> =>
  h.readAdmin<DbChainDraft>("drafts", `select=${CHAIN_COLUMNS}&org_id=eq.${orgId}&company_id=eq.${companyId}&order=sequence.asc,version.asc`);
/** Every draft row of an organization with the phase D columns, oldest first. */
export const dbOrgDrafts = (h: Harness, orgId: string): Promise<DbChainDraft[]> =>
  h.readAdmin<DbChainDraft>("drafts", `select=${CHAIN_COLUMNS}&org_id=eq.${orgId}&order=created_at.asc,id.asc`);
/** `sequence.version:STATE` of each row, in the order given (for a readable assertion of a whole chain). */
export const chainLabels = (rows: readonly Pick<DbChainDraft, "sequence" | "version" | "state">[]): string[] => rows.map((r) => `${r.sequence}.${r.version}:${r.state}`);
/** The text a draft holds (subject, segments, quotes), for the "no text in an audit row" sweeps. */
export const chainTexts = (rows: readonly DbChainDraft[]): string[] => rows.flatMap((r) => draftTexts(r.subject ?? "", r.segments, r.evidence as never));

export interface WorldPrint { draftRows: number; drafts: string; outreach: string; audit: number }
/**
 * What a refused request must leave as it was: every draft row (a digest of the whole rows), every sent message (digest) and the number of audit rows. Two equal prints mean nothing was
 * written and nothing was audited. Callers that expect an audit row (ROLE_DENIED, CROSS_ORG_ACCESS_DENIED) compare `audit` with an exact increase instead.
 */
export async function worldPrint(h: Harness, orgId: string): Promise<WorldPrint> {
  const digestOf = (rows: unknown[]): string => createHash("sha256").update(rows.map((r) => JSON.stringify(r)).sort().join("\n")).digest("hex");
  const drafts = await h.readAdmin<Record<string, unknown>>("drafts", `select=*&org_id=eq.${orgId}`);
  const outreach = await h.readAdmin<Record<string, unknown>>("outreach_messages", `select=*&org_id=eq.${orgId}`);
  return { draftRows: drafts.length, drafts: digestOf(drafts), outreach: digestOf(outreach), audit: (await allAuditRows(h, orgId)).length };
}

/** The Outreach list item of a draft's message, or undefined. */
export const outreachOfDraft = (l: OutreachList, draftId: string): OutreachMessageView | undefined => l.items.find((i) => i.draft_id === draftId);

export interface SentFirst extends SentSeed { scenario: Scenario }
/**
 * A first message that was sent: a company (any `domain`, so a mock mode can be chosen) with an EXPORTED draft seeded through the guarded helpers, marked as sent through the real route
 * (the world's Reviewer unless `by` is given). The draft cites two findings (leeds, careers), which is the snapshot a follow-up may use.
 */
export async function seedSentFirst(
  w: M5World,
  o: { name?: string; domain?: string; country?: string; status?: string; channel?: OutreachChannel; sent_on?: string; follow_up_on?: string | null; by?: TestClient } = {},
): Promise<SentFirst> {
  const scenario = await seedExported(w, { name: o.name ?? uniqueName("D Freight"), domain: o.domain, country: o.country, status: o.status });
  const body: { channel: OutreachChannel; sent_on?: string; follow_up_on?: string | null } = { channel: o.channel ?? "email" };
  if (o.sent_on !== undefined) body.sent_on = o.sent_on;
  if (o.follow_up_on !== undefined) body.follow_up_on = o.follow_up_on;
  const msg = await markSent(o.by ?? w.reviewer, scenario.draftId!, body);
  return { name: scenario.name, companyId: scenario.companyId, draftId: scenario.draftId!, msg, scenario };
}

/**
 * A follow-up draft row inserted with the secret key (a fixture for the guard and the "waiting" cases): sequence 2, the given parent, the state reached by the legal steps. It cites the
 * first message's two findings and repeats its evidence, so it passes the edit checks of V1 to V7 (the clean follow-up of the mock says the same). Needs a sent first message.
 */
export async function seedFollowUpRow(w: M5World, first: SentFirst, o: { version?: number; state?: "DRAFT_READY" | "APPROVED" | "EXPORTED" | "REJECTED" | "NEEDS_RESOLUTION" } = {}): Promise<string> {
  const ids = first.scenario.ids as { leeds: string; careers: string };
  const facts = first.scenario.facts;
  const target = o.state ?? "DRAFT_READY";
  const row = await w.h.seed<{ id: string }>("drafts", {
    org_id: w.org.id,
    company_id: first.companyId,
    version: o.version ?? 1,
    sequence: 2,
    parent_draft_id: first.draftId,
    subject: "A short follow-up to my earlier note",
    segments: followUpSegments(ids, w.sender || "Clear, fast websites for new logistics sites"),
    state: target === "NEEDS_RESOLUTION" ? "NEEDS_RESOLUTION" : "DRAFT_READY",
    validator_result: target === "NEEDS_RESOLUTION" ? { passed: false, failures: [{ rule: "V7", segment: 0, message: "seeded" }] } : { passed: true, failures: [] },
    evidence: [storedEvidenceOf(ids.leeds, facts.leeds), storedEvidenceOf(ids.careers, facts.careers)],
    requested_by: w.researcher.user.id,
  });
  const now = new Date().toISOString();
  const steps: Record<string, unknown>[] =
    target === "APPROVED" ? [{ state: "APPROVED", approved_by: w.reviewer.user.id, approved_at: now }]
    : target === "EXPORTED" ? [{ state: "APPROVED", approved_by: w.reviewer.user.id, approved_at: now }, { state: "EXPORTED", exported_at: now }]
    : target === "REJECTED" ? [{ state: "REJECTED", rejection_reason: "Rejected by the test setup", rejected_at: now }]
    : [];
  for (const step of steps) {
    const r = await w.h.service("PATCH", `/drafts?org_id=eq.${w.org.id}&id=eq.${row.id}`, step);
    if (r.status >= 300) throw new Error(`seedFollowUpRow: moving to ${String(step.state)}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  }
  return row.id;
}

/** The segments of a clean follow-up as the mock writes one (an earlier-note question, one quoted statement that cites the careers finding, the sender sentence = the offer headline). */
export function followUpSegments(ids: { leeds: string; careers: string }, senderSentence: string): DraftSegment[] {
  return [
    { type: "question", text: "Could you take a quick look at my earlier note?", fact_ids: [] },
    { type: "statement", text: "Your website says: We have 6 open positions at our Leeds site.", fact_ids: [ids.careers] },
    { type: "sender_statement", text: senderSentence, fact_ids: [] },
  ];
}

// ---- the catalog (optional) ----

/**
 * Why the catalog checks are skipped, or null. They read `pg_catalog` through the Supabase Management API (the Data API cannot read it, and no direct database driver is installed), with
 * hard-coded read-only SELECTs, and need SUPABASE_ACCESS_TOKEN in the environment. Without it the behavioural proofs of the same rules still run.
 */
export const catalogSkipReason = (env: Record<string, string | undefined> = process.env): string | null => {
  if (!env.SUPABASE_ACCESS_TOKEN?.trim()) return "SUPABASE_ACCESS_TOKEN is not set: the catalog checks (constraint definitions, function grants) need the Management API; the behavioural proofs still run";
  if (!env.NEXT_PUBLIC_SUPABASE_URL?.trim()) return "NEXT_PUBLIC_SUPABASE_URL is not set";
  return null;
};
/** One read-only SELECT against the project's database (Management API). Anything that is not a single SELECT is refused here. */
export async function catalogQuery<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  if (!/^\s*select\b/i.test(sql) || /;\s*\S/.test(sql)) throw new Error("catalogQuery runs one read-only SELECT");
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0];
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  const body: unknown = await res.json().catch(() => null);
  if (res.status !== 200 && res.status !== 201) throw new Error(`catalog query failed: HTTP ${res.status}`);
  return (Array.isArray(body) ? body : []) as T[];
}
