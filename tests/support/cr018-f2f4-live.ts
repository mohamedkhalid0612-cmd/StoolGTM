/**
 * CR-018 phases F2 to F4 LIVE helpers (WS-QA): shared by tests/acceptance/CR018-F201 (people search), F301 (reading replies, stop words), F401 (answers, meetings, hand-overs, bell, replies API)
 * and F501 (privacy). A NEW file: it imports the CR-016 and CR-018 live helpers, the M5 seeding and the harness and changes none of them. Nothing here imports product SERVICE code; the contracts
 * (lib/contracts, lib/domain/linkedin-codes) are the API under test and may be imported.
 *
 * What is here:
 *  - worlds: `makeRoleWorld` (an ICP WITH decision roles, which the people search needs: `richInput()` of the older helpers has none, so a world made by `makeM5World` or `makeLight` never searches);
 *  - database reads the older helpers lack (secret key): contacts with `source`, `do_not_contact`, `thread_closed_at`, `reply_checked_at`; the `replies` table; drafts with `reply_to_id`; outreach rows
 *    with `outcome_source`; every audit action of F2 to F4;
 *  - seeding through the guarded harness: a FIND_CONTACTS task (also an old or finished one), a delivered LinkedIn message the way F102 N7 builds it, a reply row in any state (for the replies API,
 *    the purge and the bell), a company change;
 *  - the fake companion's two new results (cards, texts) and the two flows "a person queues a search / a read, a device holds it, the device reports" that need no real claim (so no 2-minute gap);
 *  - the bell and replies routes, typed with the contract.
 *
 * TIME TRAVEL: only by editing the test's OWN rows through the service role (never the server's clock): `queued_at` of an INSERTED task, `claimed_at` in the one move QUEUED to CLAIMED
 * (`forceClaim`), `finished_at` of a task ended by hand, `reply_checked_at` (null to a value is free), `received_at` / `expires_at` of an INSERTED reply.
 */
import { expect } from "vitest";
import { ReplyList, ReplyView } from "../../lib/contracts/replies";
import { NotificationList } from "../../lib/contracts/notifications";
import { TaskView, type ConnectionState, type TaskKind } from "../../lib/contracts/linkedin";
import type { DraftOfferContext } from "../../lib/contracts/draft";
import { addDaysIso, utcToday } from "./cr015";
import { HOUR, MINUTE, SECOND, body, dbTasks, forceClaim, forceCancel, forceEndAt, isoAgo, isoIn, lk, patchRow, seedContact, seedDevice, seedTask, sha256, sleep, type FakeCompanion, type SeededContact } from "./cr016-live";
import { seedSystemDraft } from "./cr018-live";
import { freshOffers, generateOffers, getSelected, kindOf, richInput, saveIcp, selectOfferRaw } from "./m4d";
import { ROLE_COMBOS, seedCompany, type M5World } from "./m5";
import { addUser, makeWorkspace } from "./m2";
import type { Harness, HttpResult, TestClient } from "./supabase";

export const LONG = 900_000;
/** A companion call can start a background pass of its own (at most one a minute per organization): let it end before the next case seeds. */
export const settle = (): Promise<void> => sleep(6 * SECOND);

// ---------------------------------------------------------------------------------------------------------------------
// Worlds
// ---------------------------------------------------------------------------------------------------------------------

/** The job titles the F2 worlds use, in the ICP's order. The claim must hand them out lower-cased and in this order. */
export const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager"] as const;

/**
 * An organization with an Admin, a Reviewer and a Researcher and a saved ICP that HAS decision roles (`roles`; null = none, like `makeLight`), and, with `offer: true`, the selected mock REGULAR offer
 * (saved AFTER the ICP: a newer ICP version would invalidate it). Shaped like `M5World`. A few seconds (more with the offer).
 */
export async function makeRoleWorld(h: Harness, prefix: string, roles: readonly string[] | null, o: { offer?: boolean } = {}): Promise<M5World> {
  const ws = await makeWorkspace(h, prefix, [...ROLE_COMBOS.admin]);
  const reviewer = await addUser(h, ws.org, [...ROLE_COMBOS.reviewer]);
  const researcher = await addUser(h, ws.org, [...ROLE_COMBOS.researcher]);
  const base = richInput();
  const profile = roles === null ? base.profile : { ...base.profile, decision_roles: roles.map((text) => ({ text, label: "FROM_YOU" as const })) };
  const icp = await saveIcp(ws.admin, { criteria: base.criteria, profile });
  let offers: DraftOfferContext[] = [];
  let sender = "";
  if (o.offer) {
    await generateOffers(ws.admin);
    const regular = kindOf(await freshOffers(ws.admin), "REGULAR");
    const sel = await selectOfferRaw(ws.admin, { offer_id: regular.id, confirm: true });
    expect([200, 201], `select answers 200 (HTTP ${sel.status}: ${sel.text.slice(0, 200)})`).toContain(sel.status);
    const ctx = await getSelected(ws.admin);
    offers = [{ kind: ctx.offer.kind, name: ctx.offer.name, headline: ctx.offer.headline, description: ctx.offer.description, cta: ctx.offer.cta }];
    sender = ctx.offer.headline;
  }
  return { h, ws, org: ws.org, admin: ws.admin, reviewer, researcher, both: reviewer, icp, offers, sender };
}

/** A company with a business name that identifies it for `pickBestCard` (every word of the name must be a whole word of a card's headline): `Harborline <runId> <tag> Ltd`. */
export const companyName = (h: Harness, tag: string): string => `Harborline ${h.runId} ${tag} Ltd`;

// ---------------------------------------------------------------------------------------------------------------------
// Database reads (secret key) the older helpers lack
// ---------------------------------------------------------------------------------------------------------------------

export interface DbContactFull {
  id: string; org_id: string; company_id: string; name: string; profile_url: string; connection_state: ConnectionState; connection_changed_at: string | null; added_by: string | null; source: string;
  do_not_contact: boolean; thread_closed_at: string | null; reply_checked_at: string | null; created_at: string;
}
export const contactsFull = (h: Harness, orgId: string, extra = ""): Promise<DbContactFull[]> => h.readAdmin<DbContactFull>("outreach_contacts", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export async function contactFull(h: Harness, orgId: string, id: string): Promise<DbContactFull> {
  const rows = await contactsFull(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`contact ${id} not found in organization ${orgId}`);
  return rows[0];
}

export interface DbReply {
  id: string; org_id: string; company_id: string; contact_id: string; outreach_id: string | null; text: string | null; text_hash: string; received_at: string; expires_at: string; state: string;
  class: string | null; class_source: string | null; hand_over: string[]; answer_draft_id: string | null; classify_attempts: number; created_at: string; updated_at: string;
}
export const dbReplies = (h: Harness, orgId: string, extra = ""): Promise<DbReply[]> => h.readAdmin<DbReply>("replies", `select=*&org_id=eq.${orgId}${extra}&order=received_at.asc,id.asc`);
export async function dbReply(h: Harness, orgId: string, id: string): Promise<DbReply> {
  const rows = await dbReplies(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`reply ${id} not found in organization ${orgId}`);
  return rows[0];
}

export interface DbDraftFull {
  id: string; org_id: string; company_id: string; version: number; sequence: number; state: string; reply_to_id: string | null; parent_draft_id: string | null; requested_by: string | null;
  approved_by: string | null; approved_at: string | null; approved_via: string | null; subject: string | null; segments: { type: string; text: string }[]; evidence: unknown[];
}
export const dbDraftsFull = (h: Harness, orgId: string, extra = ""): Promise<DbDraftFull[]> => h.readAdmin<DbDraftFull>("drafts", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export const answersOf = (h: Harness, orgId: string, extra = ""): Promise<DbDraftFull[]> => dbDraftsFull(h, orgId, `&sequence=eq.3${extra}`);
export const textOfDraft = (d: DbDraftFull): string => d.segments.map((s) => s.text.trim()).filter(Boolean).join(" ");

export interface DbOutreachFull {
  id: string; org_id: string; company_id: string; draft_id: string; channel: string; sent_on: string; sent_by: string | null; source: string; outcome: string | null; outcome_at: string | null;
  outcome_by: string | null; outcome_source: string | null; follow_up_on: string | null;
}
export const outreachFull = (h: Harness, orgId: string, extra = ""): Promise<DbOutreachFull[]> => h.readAdmin<DbOutreachFull>("outreach_messages", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export async function outreachRow(h: Harness, orgId: string, id: string): Promise<DbOutreachFull> {
  const rows = await outreachFull(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`outreach message ${id} not found in organization ${orgId}`);
  return rows[0];
}

export interface DbDecisionFull { draft_id: string; decision: "RELEASED" | "HELD"; reasons: string[]; band: string | null; overall: number | null; draft_kind: string }
export async function decisionOf(h: Harness, orgId: string, draftId: string): Promise<DbDecisionFull | null> {
  return (await h.readAdmin<DbDecisionFull>("autopilot_decisions", `select=*&org_id=eq.${orgId}&draft_id=eq.${draftId}`))[0] ?? null;
}

export interface AuditRow { id: number; actor: string | null; action: string; target_type: string | null; target_id: string | null; details: Record<string, unknown> | null }
const AUDIT_COLUMNS = "id,actor,action,target_type,target_id,details";
/** The audit rows of an organization with one of these actions, oldest first. */
export const auditRows = (h: Harness, orgId: string, actions: readonly string[], extra = ""): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=${AUDIT_COLUMNS}&org_id=eq.${orgId}&action=in.(${actions.join(",")})${extra}&order=id.asc`);
/** Every audit row of an organization. */
export const auditAll = (h: Harness, orgId: string): Promise<AuditRow[]> => h.readAdmin<AuditRow>("audit_events", `select=${AUDIT_COLUMNS}&org_id=eq.${orgId}&order=id.asc`);
export const detailsOf = (r: AuditRow): Record<string, unknown> => r.details ?? {};
/** The audit rows with no organization (the retention job's), newer than an id. */
export const auditOrgless = (h: Harness, action: string, afterId: number): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=${AUDIT_COLUMNS}&org_id=is.null&action=eq.${action}&id=gt.${afterId}&order=id.asc`);
/** The newest audit row id on the whole database (a mark to read "what came after"). */
export async function auditMark(h: Harness): Promise<number> {
  const rows = await h.readAdmin<{ id: number }>("audit_events", "select=id&order=id.desc&limit=1");
  return rows[0]?.id ?? 0;
}

/** A guarded PATCH of one company of a tracked test organization. */
export const patchCompany = (w: Pick<M5World, "h" | "org">, companyId: string, patch: Record<string, unknown>): Promise<HttpResult> => patchRow(w.h, "companies", w.org.id, companyId, patch);
/** Every researched company of the organization goes ON_HOLD (one guarded PATCH): the world is quiet again for the next case. */
export async function retireResearched(w: Pick<M5World, "h" | "org">): Promise<void> {
  const r = await w.h.service("PATCH", `/companies?org_id=eq.${w.org.id}&status=eq.RESEARCHED`, { status: "ON_HOLD" });
  if (r.status >= 300) throw new Error(`retireResearched: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}
/** Cancels every QUEUED task of these kinds (the legal move; a task a device holds is left alone). */
export async function cancelQueued(w: Pick<M5World, "h" | "org">, kinds: readonly TaskKind[]): Promise<number> {
  const rows = await dbTasks(w.h, w.org.id, `&state=eq.QUEUED&kind=in.(${kinds.join(",")})`);
  for (const t of rows) await forceCancel(w.h, w.org.id, t.id);
  return rows.length;
}

// ---------------------------------------------------------------------------------------------------------------------
// FIND_CONTACTS tasks and result cards
// ---------------------------------------------------------------------------------------------------------------------

/** A FIND_CONTACTS row as the table holds it (a search has no contact). */
export interface DbFind { id: string; org_id: string; kind: string; state: string; company_id: string; contact_id: string | null; queued_by: string | null; queued_at: string; claimed_at: string | null; finished_at: string | null; result_code: string | null; device_id: string | null }
export const dbFinds = (h: Harness, orgId: string, extra = ""): Promise<DbFind[]> => h.readAdmin<DbFind>("linkedin_tasks", `select=*&org_id=eq.${orgId}&kind=eq.FIND_CONTACTS${extra}&order=queued_at.asc,id.asc`);

/** A QUEUED search written straight into the table (nobody asked for it unless `queuedBy` is given); `queuedAgoMs` backdates `queued_at`. ASSUMPTION: the insert may carry an explicit `queued_at`. */
export async function seedFindTask(w: Pick<M5World, "h" | "org">, companyId: string, o: { queuedBy?: string | null; queuedAgoMs?: number } = {}): Promise<string> {
  const row = await w.h.seed<{ id: string }>("linkedin_tasks", {
    org_id: w.org.id, kind: "FIND_CONTACTS", state: "QUEUED", company_id: companyId, contact_id: null, queued_by: o.queuedBy ?? null, ...(o.queuedAgoMs !== undefined ? { queued_at: isoAgo(o.queuedAgoMs) } : {}),
  });
  return row.id;
}

/**
 * A search that ended `agoMs` ago: COMPLETED (code NONE_FOUND) or FAILED (code TIMEOUT), made of an inserted QUEUED row, one legal move to CLAIMED (with `claimed_at` of the same age) and one to the end
 * (with `finished_at` of that age). The claim counts for the limits of ITS day and hour only. Returns the task id.
 */
export async function pastFind(w: Pick<M5World, "h" | "org">, deviceId: string, companyId: string, o: { agoMs: number; end?: "COMPLETED" | "FAILED" }): Promise<string> {
  const id = await seedFindTask(w, companyId, { queuedAgoMs: o.agoMs + MINUTE });
  await forceClaim(w.h, w.org.id, id, deviceId, { claimedAgoMs: o.agoMs, leaseInMs: HOUR });
  const end = o.end ?? "COMPLETED";
  if (end === "COMPLETED") await forceEndAt(w.h, w.org.id, id, isoAgo(o.agoMs), "NONE_FOUND");
  else await patchRow(w.h, "linkedin_tasks", w.org.id, id, { state: "FAILED", finished_at: isoAgo(o.agoMs), lease_expires_at: null, result_code: "TIMEOUT" }, { extra: "&state=eq.CLAIMED" });
  return id;
}

/** One people-search result card. Names, headlines and links of the tests carry the run id, so a leak sweep can look for them. */
export interface Card { name: string; headline: string; profile_url: string }
export const cardOf = (h: Harness, tag: string, headline: string, o: { slug?: string; name?: string } = {}): Card => {
  const slug = (o.slug ?? `zc-${h.runId}-${tag}`).toLowerCase().replace(/[^a-z0-9_%-]/g, "-");
  return { name: o.name ?? `Zqcard ${h.runId} ${tag}`, headline, profile_url: `https://www.linkedin.com/in/${slug}` };
};
export const sendCards = (c: FakeCompanion, taskId: string, cards: readonly unknown[]): Promise<HttpResult> => c.result(taskId, { outcome: "DONE", code: "FOUND", candidates: cards });
export const sendNoCards = (c: FakeCompanion, taskId: string): Promise<HttpResult> => c.result(taskId, { outcome: "DONE", code: "NONE_FOUND" });
export const sendTexts = (c: FakeCompanion, taskId: string, texts: readonly string[]): Promise<HttpResult> => c.result(taskId, { outcome: "DONE", code: "NEW_MESSAGES", messages: texts.map((text) => ({ text })) });
export const sendNoNew = (c: FakeCompanion, taskId: string): Promise<HttpResult> => c.result(taskId, { outcome: "DONE", code: "NO_NEW_MESSAGES" });
export const sendNoThread = (c: FakeCompanion, taskId: string): Promise<HttpResult> => c.result(taskId, { outcome: "DONE", code: "NO_THREAD" });

/** A claim fabricated two days ago does not count for any limit of today. */
const OLD_CLAIM = 2 * 24 * HOUR;

/** A person queues a search, a device "holds" it (one legal move) and reports `payload`. Returns the task id and the raw answer of the result route. */
export async function runFind(w: M5World, companion: FakeCompanion, companyId: string, payload: (taskId: string) => Promise<HttpResult>, o: { by?: TestClient } = {}): Promise<{ taskId: string; res: HttpResult }> {
  const queued = body(await lk(o.by ?? w.reviewer).queue({ kind: "FIND_CONTACTS", company_id: companyId }), 201, TaskView);
  await forceClaim(w.h, w.org.id, queued.id, companion.deviceId!, { claimedAgoMs: OLD_CLAIM, leaseInMs: HOUR });
  return { taskId: queued.id, res: await payload(queued.id) };
}

/** A person queues a conversation read of one contact, a device "holds" it and reports `payload`. */
export async function runRead(w: M5World, companion: FakeCompanion, contactId: string, payload: (taskId: string) => Promise<HttpResult>, o: { by?: TestClient } = {}): Promise<{ taskId: string; res: HttpResult }> {
  const queued = body(await lk(o.by ?? w.reviewer).queue({ kind: "CHECK_REPLY", contact_id: contactId }), 201, TaskView);
  await forceClaim(w.h, w.org.id, queued.id, companion.deviceId!, { claimedAgoMs: OLD_CLAIM, leaseInMs: HOUR });
  return { taskId: queued.id, res: await payload(queued.id) };
}
/** The same for texts the contact wrote; the answer must be 200. */
export async function readTexts(w: M5World, companion: FakeCompanion, contactId: string, texts: readonly string[]): Promise<string> {
  const { taskId, res } = await runRead(w, companion, contactId, (id) => sendTexts(companion, id, texts));
  expect(res.status, `the read result was accepted (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toBe(200);
  return taskId;
}

// ---------------------------------------------------------------------------------------------------------------------
// A delivered LinkedIn message (the way F102 N7 builds one)
// ---------------------------------------------------------------------------------------------------------------------

export interface DeliveredOpts {
  /** How long ago the message was delivered (default 5 hours). */
  agoMs?: number;
  /** `reply_checked_at`: how long ago the conversation was last read (default 1 minute ago, so the tick does not queue a read); null = never read. */
  checkedAgoMs?: number | null;
  country?: string;
  status?: string;
  name?: string;
  /** The contact's name (default a made-up marker). */
  contactName?: string;
  slug?: string;
}
export interface Delivered { companyId: string; companyName: string; domain: string; contact: SeededContact; draftId: string; taskId: string; outreachId: string; text: string }

/**
 * A researched company with a CONNECTED contact and ONE delivered LinkedIn message: an approved draft, a MESSAGE task a device holds, the draft EXPORTED, the companion's outreach record and the task
 * ended COMPLETED at the delivery time. Everything is reached by legal moves (the guards check each one). ASSUMPTION (from F102 N7, not yet run live): the outreach insert is accepted while the
 * message task of the draft is CLAIMED, and the reply schedule reads the finish time of that task as the delivery time.
 */
export async function seedDelivered(w: M5World, deviceId: string, tag: string, o: DeliveredOpts = {}): Promise<Delivered> {
  const h = w.h;
  const agoMs = o.agoMs ?? 5 * HOUR;
  const company = await seedCompany(w, { name: o.name ?? companyName(h, tag), country: o.country, status: o.status });
  const contact = await seedContact(w, company.id, tag, { state: "CONNECTED", changedAgoMs: agoMs + 2 * 24 * HOUR, ...(o.contactName !== undefined ? { name: o.contactName } : {}), ...(o.slug !== undefined ? { slug: o.slug } : {}) });
  const draft = await seedSystemDraft(w, company.id, { state: "APPROVED", approvedBy: w.reviewer.user.id });
  const taskId = await seedTask(w, { kind: "MESSAGE", companyId: company.id, contactId: contact.id, draftId: draft.id, textHash: sha256(draft.text), queuedBy: w.reviewer.user.id });
  await forceClaim(h, w.org.id, taskId, deviceId, { claimedAgoMs: agoMs + MINUTE, leaseInMs: HOUR });
  const exported = await h.service("PATCH", `/drafts?org_id=eq.${w.org.id}&id=eq.${draft.id}`, { state: "EXPORTED", exported_at: isoAgo(agoMs) });
  if (exported.status >= 300) throw new Error(`seedDelivered: the draft could not be exported (HTTP ${exported.status} ${exported.text.slice(0, 160)})`);
  const sentOn = addDaysIso(utcToday(), -Math.floor(agoMs / (24 * HOUR)));
  const sent = await h.service("POST", "/outreach_messages", { org_id: w.org.id, company_id: company.id, draft_id: draft.id, channel: "linkedin", sent_on: sentOn, sent_by: w.reviewer.user.id, follow_up_on: null, source: "companion" }, "return=representation");
  const outreach = Array.isArray(sent.json) ? (sent.json[0] as { id?: string } | undefined) : undefined;
  if (sent.status >= 300 || !outreach?.id) throw new Error(`seedDelivered: the outreach record was refused (HTTP ${sent.status} ${sent.text.slice(0, 200)})`);
  await forceEndAt(h, w.org.id, taskId, isoAgo(agoMs));
  const checked = o.checkedAgoMs === undefined ? MINUTE : o.checkedAgoMs;
  if (checked !== null) await patchRow(h, "outreach_contacts", w.org.id, contact.id, { reply_checked_at: isoAgo(checked) });
  return { companyId: company.id, companyName: company.name, domain: company.domain, contact, draftId: draft.id, taskId, outreachId: outreach.id, text: draft.text };
}

/** A device row for the fake companion's tasks of a world that never pairs one (a delivery needs a device to hold the message). */
export const aDevice = (w: Pick<M5World, "h" | "org">, label: string): Promise<string> => seedDevice(w, { label });

// ---------------------------------------------------------------------------------------------------------------------
// Reply rows written directly (the replies API, the purge, the bell)
// ---------------------------------------------------------------------------------------------------------------------

export interface ReplyFixture {
  companyId: string;
  contactId: string;
  outreachId?: string | null;
  /** Default a unique made-up text. */
  text?: string;
  state?: "NEW" | "CLASSIFIED" | "HANDED_OVER" | "CLOSED" | "ANSWERED";
  cls?: string;
  handOver?: readonly string[];
  receivedAgoMs?: number;
  /** Milliseconds from now to the end of retention (negative = already over). Default 30 days. */
  expiresInMs?: number;
  answerDraftId?: string;
}
let replySeq = 0;
/**
 * A reply row written through the guarded harness: inserted NEW (the only way the guard allows), then moved by the legal steps to `state`. HANDED_OVER carries the reasons (default UNCLEAR), CLASSIFIED
 * and ANSWERED the class (default INTERESTED, source ai). In a world whose Autopilot is on, a CLASSIFIED row is answered or handed over by the next tick: use another state or another world.
 */
export async function seedReplyRow(w: Pick<M5World, "h" | "org">, f: ReplyFixture): Promise<DbReply> {
  replySeq += 1;
  const text = f.text ?? `Zq reply ${w.h.runId} ${replySeq}`;
  const received = isoAgo(f.receivedAgoMs ?? 1 * MINUTE);
  const row = await w.h.seed<DbReply>("replies", {
    org_id: w.org.id, company_id: f.companyId, contact_id: f.contactId, outreach_id: f.outreachId ?? null, text, text_hash: sha256(`${text}|${replySeq}`), received_at: received, expires_at: isoIn(f.expiresInMs ?? 30 * 24 * HOUR),
  });
  const state = f.state ?? "NEW";
  const org = w.org.id;
  if (state === "NEW") return row;
  if (state === "CLASSIFIED" || state === "ANSWERED") {
    await patchRow(w.h, "replies", org, row.id, { state: "CLASSIFIED", class: f.cls ?? "INTERESTED", class_source: "ai", hand_over: [...(f.handOver ?? [])] });
    if (state === "ANSWERED") await patchRow(w.h, "replies", org, row.id, { state: "ANSWERED", answer_draft_id: f.answerDraftId });
  } else if (state === "HANDED_OVER") {
    await patchRow(w.h, "replies", org, row.id, { state: "HANDED_OVER", class: f.cls ?? "OTHER", class_source: "rule", hand_over: [...(f.handOver ?? ["UNCLEAR"])] });
  } else {
    await patchRow(w.h, "replies", org, row.id, { state: "CLOSED", class: f.cls ?? "OTHER", class_source: "rule", hand_over: [...(f.handOver ?? [])] });
  }
  return dbReply(w.h, org, row.id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

export const repliesRaw = (c: TestClient, query = ""): Promise<HttpResult> => c.app("GET", `/api/replies${query}`);
export const getReplies = async (c: TestClient, query = ""): Promise<ReplyList> => body(await repliesRaw(c, query), 200, ReplyList);
export const handleReplyRaw = (c: TestClient, id: string, payload: unknown = { action: "HANDLED" }): Promise<HttpResult> => c.app("PUT", `/api/replies/${id}`, payload);
export const handleReply = async (c: TestClient, id: string): Promise<ReplyView> => body(await handleReplyRaw(c, id), 200, ReplyView);
/** The bell as one person sees it, at its page maximum. */
export const bellOf = async (c: TestClient, query = "?limit=50"): Promise<{ res: HttpResult; list: NotificationList }> => {
  const res = await c.app("GET", `/api/notifications${query}`);
  return { res, list: body(res, 200, NotificationList) };
};
export const keysOf = (v: unknown): string[] => Object.keys(v as Record<string, unknown>).sort();

// ---------------------------------------------------------------------------------------------------------------------
// Leak sweeps over the tables (secret key)
// ---------------------------------------------------------------------------------------------------------------------

/** The tables of an organization that a name, a headline, a profile link or a reply text could leak into (every one has an `org_id` column). */
export const SCAN_TABLES = [
  "audit_events", "linkedin_tasks", "outreach_contacts", "autopilot_decisions", "autopilot_counters", "autopilot_settings", "linkedin_settings", "drafts", "outreach_messages", "replies", "companies",
] as const;
/** The `table: needle` pairs found in the rows of an organization (whole rows, as JSON). Empty means none of the needles is stored in any of the tables. */
export async function scanTables(h: Harness, orgId: string, needles: readonly string[], tables: readonly string[] = SCAN_TABLES): Promise<string[]> {
  const hits: string[] = [];
  for (const table of tables) {
    const text = JSON.stringify(await h.readAdmin(table, `select=*&org_id=eq.${orgId}`));
    for (const n of needles) if (n.length > 0 && text.includes(n)) hits.push(`${table}: ${n}`);
  }
  return hits;
}

/** A guarded PATCH that must have worked: a refused change (a column the guard does not allow) is a fault of the SCENE, named here, not of the product case that follows. */
export function mustPatch(res: HttpResult, why: string): void {
  if (res.status >= 300 || (Array.isArray(res.json) && res.json.length === 0)) throw new Error(`scene setup failed (${why}): HTTP ${res.status} ${res.text.slice(0, 200)}`);
}
