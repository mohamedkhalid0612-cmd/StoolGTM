/**
 * CR-016 phase E1: the claim, the one place a task is handed to the companion (contract: POST /api/companion/claim; kickoff E1.4). The device is authenticated by its token (companion-auth.ts);
 * the organization is the device's organization and nothing the request says.
 *
 * What happens on one call, in this order:
 *   1. HOUSEKEEPING (a lazy sweep, because nothing else runs on a clock): a lease that ran out returns a CONNECT or CHECK_CONNECTION to the queue (or ends it FAILED after LINKEDIN_MAX_ATTEMPTS
 *      claims) but NEVER a MESSAGE that was claimed for real: that one may already be in the person's inbox, so it ends NEEDS_PERSON with DELIVERY_UNKNOWN and pauses the organization (leaseOutcome
 *      in lib/domain/linkedin.ts is the one rule; it runs for the task of any device, a revoked one included); a
 *      connection request pending longer than the expiry becomes NOT_ACCEPTED, and a contact that has been UNKNOWN for longer than the expiry goes back to NOT_CONNECTED (M5b-I20); a waiting message whose contact is NOT_ACCEPTED or NOT_CONNECTED is cancelled, and one whose contact is
 *      CONNECTED becomes QUEUED when the acceptance time plus the wait has passed; a contact that has been REQUEST_QUEUED for more than 10 minutes with no QUEUED or CLAIMED CONNECT task (the
 *      insert of its task failed) goes back to NOT_CONNECTED, before the waiting messages are looked at.
 *   2. The reasons nothing is handed out, in the contract's order: DISABLED, KILL_SWITCH, PAUSED, OUTSIDE_WINDOW, DEVICE_BUSY, then the limits (DAILY_LIMIT, HOURLY_LIMIT, MIN_GAP), then
 *      NOTHING_QUEUED. A message limit never holds back a connection request (each kind has its own budget); the minimum gap counts every kind and every device.
 *   3. For each queued task the server looks at again, with fresh data, whether it may still go (the draft is still the approved version that was queued, the text still fits, the company is
 *      not blocked, the contact is in the state the task needs, a follow-up is still wanted). A task that may not go is CANCELLED with a fixed code and the next one is tried.
 *   4. ONE atomic take (store.claimTask: the settings row is locked and every limit counted again, so two devices can never exceed a limit together).
 *   5. Only when nothing else was handed out: a CHECK_CONNECTION task is made for a pending contact that was not looked at for LINKEDIN_CHECK_MIN_HOURS (not for a rehearsal).
 *
 * CR-018 adds two kinds of task to the same flow: FIND_CONTACTS (a people search: no contact, the company's name and the ICP's job-title phrases are handed out, nothing else; it counts to `search_daily`
 * and `search_hourly`; one that waited FIND_QUEUE_EXPIRY_HOURS is cancelled by the housekeeping) and CHECK_REPLY (a conversation read: the contact's profile link and the number of messages wanted; it
 * counts to `reply_check_daily`). A task for a contact who asked to be left alone is cancelled whatever its kind. Neither new kind shares a counter with a message, a request or a connection check.
 *
 * A rehearsal (`rehearse: true`) goes through every step except that nothing counts: no claim time, no attempt, no audit row, no check task is made, and its result changes nothing.
 * The answer to the companion carries the profile link and, for a message, the approved text and its hash: never the contact's name. Audit details: ids, kinds and counts.
 */
import { hasHighReaderScore } from "./persona-service";
import { hasQualifiedOutreach } from "./outreach-qualification";
import { randomUUID } from "node:crypto";
import {
  FIND_QUEUE_EXPIRY_HOURS,
  LINKEDIN_CHECK_MIN_HOURS,
  LINKEDIN_FIND_MAX_CANDIDATES,
  LINKEDIN_LEASE_SECONDS,
  LINKEDIN_POLL_MIN_SECONDS,
  LINKEDIN_REPLY_MAX_MESSAGES,
  NO_TASK_REASONS,
  type ClaimedTask,
  type ClaimRequest,
  type ClaimResponse,
  type NoTaskReason,
  type TaskKind,
} from "@/lib/contracts";
import { answerProblem, holdsBookingLink } from "@/lib/domain/answer-rules";
import { isCompanyBlocked, isConsentRequired } from "@/lib/domain/draft-facts";
import { claimDraftProblem, companionText } from "@/lib/domain/draft-linkedin";
import {
  checkDue,
  leaseExpired,
  leaseOutcome,
  limitBlock,
  nextAllowedAt,
  requestExpired,
  retryAfterSeconds,
  windowStatus,
  type ClaimEvent,
  type ContactRow,
  type LimitBlock,
  type TaskRow,
} from "@/lib/domain/linkedin";
import type { CancelCode } from "@/lib/domain/linkedin-codes";
import { clearsFollowUp } from "@/lib/domain/outreach";
import { LINKEDIN_DEVICE_UNKNOWN_MESSAGE } from "@/lib/domain/linkedin-codes";
import type { AutopilotSettingsRow } from "./autopilot-store";
import type { DeviceContext } from "./companion-auth";
import { ApiError } from "./errors";
import { titleKeywordsOfOrg } from "./people-service";
import { autopilotContactPolicy } from "./autopilot-contact-policy";
import { auditLinkedin, cancelOpenTask, cancelOpenTasksOfContact, endConnectWithoutRequest, endDeliveryUnknown, pauseAfterRepeatedFailures, releaseWaitingMessages, settingsOf } from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";
import { tickFromClaim } from "./autopilot-runner";
import type { Store } from "./store";

const RETRY_CAP_SECONDS = 900;
/** How many queued tasks, expired leases, pending contacts and waiting messages one call looks at. The rest is looked at by the next call. */
const SWEEP_LIMIT = 200;
/** A contact in REQUEST_QUEUED with no open CONNECT task for longer than this is released (the insert of its task failed, or the server stopped between the two steps). */
const STUCK_REQUEST_MINUTES = 10;
/** How many candidates one call tries before it gives up. */
const TRY_LIMIT = 20;
/** The longest look-back the limits need: a week, plus a day for the length of a calendar day in a time zone. */
const EVENTS_LOOKBACK_MS = 8 * 24 * 3_600_000;

type Settings = Awaited<ReturnType<typeof settingsOf>>;

const retry = (until: Date | null, at: Date, fallbackSeconds: number): number => retryAfterSeconds(until, at, { min: LINKEDIN_POLL_MIN_SECONDS, fallbackSeconds, capSeconds: RETRY_CAP_SECONDS });
const none = (reason: NoTaskReason, retryAfter: number): ClaimResponse => ({ task: null, reason, retry_after_seconds: retryAfter });

// ---------------------------------------------------------------------------------------------------------------------
// 1. Housekeeping
// ---------------------------------------------------------------------------------------------------------------------

/** A lease that ran out (leaseOutcome says what it means for the task): back to the queue, FAILED with LEASE_LOST, or a MESSAGE that ends NEEDS_PERSON with DELIVERY_UNKNOWN. */
async function releaseExpiredLeases(store: Store, orgId: string, at: Date): Promise<void> {
  for (const t of await store.listTasksInStates(orgId, ["CLAIMED"], SWEEP_LIMIT)) {
    if (!leaseExpired(t.lease_expires_at, at)) continue;
    const outcome = leaseOutcome(t);
    if (outcome === "DELIVERY_UNKNOWN") {
      await endDeliveryUnknown(store, orgId, t, at, { extra: { by: "server" }, heldBy: t.device_id ?? undefined }); // the lease ran out: the server's own act
      continue;
    }
    if (outcome === "REQUEUE") {
      await store.transitionTask(orgId, t.id, ["CLAIMED"], "QUEUED", { device_id: null, lease_expires_at: null, rehearsed_at: null }, t.device_id ?? undefined);
      continue;
    }
    const failed = await store.transitionTask(orgId, t.id, ["CLAIMED"], "FAILED", { finished_at: at.toISOString(), result_code: "LEASE_LOST", lease_expires_at: null }, t.device_id ?? undefined);
    if (!failed) continue;
    if (t.kind === "CONNECT" && t.contact_id !== null) await endConnectWithoutRequest(store, orgId, t.contact_id, at);
    await auditLinkedin(store, orgId, null, "LINKEDIN_TASK_FAILED", { type: "linkedin_task", id: t.id }, { kind: t.kind, code: "LEASE_LOST", attempts: t.attempts, company_id: t.company_id, contact_id: t.contact_id, by: "server" });
    await pauseAfterRepeatedFailures(store, orgId, at);
  }
}

/**
 * A contact that waits for a connection request that has no task: it was moved to REQUEST_QUEUED and the insert of its CONNECT task failed (or the server stopped) before the contact could be put
 * back. Such a contact could never be queued again by a person (REQUEST_QUEUED is refused as "already queued") and would block its waiting messages for ever. When it has been in REQUEST_QUEUED for
 * more than STUCK_REQUEST_MINUTES and has no QUEUED or CLAIMED CONNECT task, it goes back to NOT_CONNECTED (a compare-and-set on the state; the change time is now). One audit row for the sweep: counts only.
 */
async function releaseStuckRequests(store: Store, orgId: string, at: Date): Promise<void> {
  let released = 0;
  for (const c of await store.listContactsInStates(orgId, ["REQUEST_QUEUED"], SWEEP_LIMIT)) {
    if (c.connection_changed_at === null || at.getTime() - Date.parse(c.connection_changed_at) <= STUCK_REQUEST_MINUTES * 60_000) continue;
    const open = await store.listTasksOfContact(orgId, c.id, ["QUEUED", "CLAIMED"]);
    if (open.some((t) => t.kind === "CONNECT")) continue;
    if (await store.moveConnection(orgId, c.id, "REQUEST_QUEUED", "NOT_CONNECTED", { changed_at: at.toISOString() })) released += 1;
  }
  if (released > 0) await auditLinkedin(store, orgId, null, "LINKEDIN_CONNECTION_SET", null, { from: "REQUEST_QUEUED", to: "NOT_CONNECTED", cause: "NO_OPEN_TASK", count: released, by: "server" });
}

/** A request pending for longer than the expiry becomes NOT_ACCEPTED; the contact's waiting messages (and checks) are cancelled with it. */
async function expireRequests(store: Store, orgId: string, settings: Settings, at: Date): Promise<void> {
  for (const c of await store.listContactsInStates(orgId, ["REQUEST_PENDING"], SWEEP_LIMIT)) {
    if (!requestExpired(c.last_request_at, settings.request_expiry_days, at)) continue;
    const moved = await store.moveConnection(orgId, c.id, "REQUEST_PENDING", "NOT_ACCEPTED", { changed_at: at.toISOString() });
    if (!moved) continue;
    await auditLinkedin(store, orgId, null, "LINKEDIN_CONNECTION_EXPIRED", { type: "linkedin_contact", id: c.id }, { company_id: c.company_id, contact_id: c.id });
    await cancelOpenTasksOfContact(store, orgId, c.id, "NOT_ACCEPTED", at, null);
  }
}

/**
 * M5b-I20: a contact in UNKNOWN (a check could not tell whether the request was accepted) never expired and was looked at again for ever. It now expires like a pending request: when it
 * has been UNKNOWN for longer than the expiry days (counted from `connection_changed_at`, the time it BECAME unknown: a check that again tells nothing only stamps `connection_checked_at`), it
 * goes to NOT_CONNECTED and the contact's unclaimed tasks (its waiting messages) are cancelled. The contract has no server edge from UNKNOWN to NOT_ACCEPTED (and the database guard has none
 * either), so NOT_CONNECTED, the one legal edge that ends the checking, is used: the 90-day rule of queueing is kept by `last_request_at`, which stays. A contact a device is working on
 * right now is left for the next call. One audit row for the sweep, counts only (no contact id, no name, no link).
 *
 * The move is a compare-and-set on what this sweep SAW: the contact is read again right before it (the list may be older than the work done on the contacts before it), no task of it may be
 * CLAIMED, and the update happens only while the contact is still UNKNOWN AND its `connection_changed_at` is still the time that was read (a check that settled and came back to UNKNOWN meanwhile
 * has a new time and starts its own clock). Anything else skips the contact for this round. HONEST LIMIT: a device that claims a check of this contact in the few milliseconds between the CLAIMED
 * look and the update cannot be seen from here (the claim does not touch the contact); closing it needs one database function that moves the contact only when it has no claimed task, which is a
 * migration. If it happens, that check's "accepted" is not applied by the server (no server edge from NOT_CONNECTED to CONNECTED) and a person can set CONNECTED by hand.
 */
async function expireUnknownContacts(store: Store, orgId: string, settings: Settings, at: Date): Promise<void> {
  let expired = 0;
  let cancelled = 0;
  const stale = (c: { connection_changed_at: string | null; last_request_at: string | null }) => !requestExpired(c.connection_changed_at ?? c.last_request_at, settings.request_expiry_days, at);
  for (const listed of await store.listContactsInStates(orgId, ["UNKNOWN"], SWEEP_LIMIT)) {
    if (stale(listed)) continue;
    const c = await store.getContact(orgId, listed.id); // read again, as late as possible
    if (!c || c.connection_state !== "UNKNOWN" || stale(c)) continue;
    if ((await store.listTasksOfContact(orgId, c.id, ["CLAIMED"])).length > 0) continue;
    const moved = await store.moveConnection(orgId, c.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at.toISOString() }, { changed_at: c.connection_changed_at });
    if (!moved) continue; // a person or a result changed it first (its state or its time), or it is gone
    expired += 1;
    cancelled += await cancelOpenTasksOfContact(store, orgId, c.id, "NOT_ACCEPTED", at, null, undefined, true);
  }
  if (expired > 0) await auditLinkedin(store, orgId, null, "LINKEDIN_CONNECTION_EXPIRED", null, { from: "UNKNOWN", to: "NOT_CONNECTED", count: expired, cancelled_tasks: cancelled, by: "server" });
}

/** Waiting messages: cancelled when the contact will not be connected, queued when the contact is CONNECTED and the wait after acceptance has passed. */
async function advanceWaitingMessages(store: Store, orgId: string, settings: Settings, at: Date): Promise<void> {
  const waiting = await store.listTasksInStates(orgId, ["WAITING_FOR_CONNECTION"], SWEEP_LIMIT);
  if (waiting.length === 0) return;
  const contacts = new Map((await store.getContacts(orgId, waiting.flatMap((t) => (t.contact_id === null ? [] : [t.contact_id])))).map((c) => [c.id, c]));
  const released = new Set<string>();
  for (const t of waiting) {
    const c = t.contact_id === null ? undefined : contacts.get(t.contact_id);
    if (!c) continue;
    if (c.connection_state === "NOT_ACCEPTED") await cancelOpenTask(store, orgId, t, "NOT_ACCEPTED", at, null);
    else if (c.connection_state === "NOT_CONNECTED") await cancelOpenTask(store, orgId, t, "NOT_CONNECTED", at, null);
    else if (c.connection_state === "CONNECTED" && !released.has(c.id)) {
      released.add(c.id);
      await releaseWaitingMessages(store, orgId, c, settings.message_wait_days_after_accept, at);
    }
  }
}

/**
 * CR-018 F2: a people search nobody took for FIND_QUEUE_EXPIRY_HOURS is cancelled (QUEUE_EXPIRED), so the company can be searched again instead of waiting behind a task that never runs (the companion
 * may be off for days). One audit row per task: ids and the code only.
 */
async function expireQueuedSearches(store: Store, orgId: string, at: Date): Promise<void> {
  for (const t of await store.listTasksInStates(orgId, ["QUEUED"], SWEEP_LIMIT)) {
    if (t.kind !== "FIND_CONTACTS" || at.getTime() - Date.parse(t.queued_at) < FIND_QUEUE_EXPIRY_HOURS * 3_600_000) continue;
    await cancelOpenTask(store, orgId, t, "QUEUE_EXPIRED", at, null);
  }
}

async function housekeeping(store: Store, orgId: string, settings: Settings, at: Date): Promise<void> {
  await releaseExpiredLeases(store, orgId, at);
  await expireQueuedSearches(store, orgId, at);
  await releaseStuckRequests(store, orgId, at);
  await expireRequests(store, orgId, settings, at);
  await expireUnknownContacts(store, orgId, settings, at);
  await advanceWaitingMessages(store, orgId, settings, at);
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. The look at a queued task with fresh data
// ---------------------------------------------------------------------------------------------------------------------

interface Ready {
  text?: string;
  hash?: string;
  firstMessage?: boolean;
  /** A people search: the company's name and the ICP's job-title phrases (never a person). */
  find?: { company_name: string; title_keywords: string[] };
  profileCheck?: { company_name: string; title_keywords: string[] };
}

/**
 * CR-018 F2: the look at a queued people search. The company must still be open (and, for a search the system queued, still have a known country that is not Germany); the ICP must still have a
 * role to search for (else the task is cancelled, never handed out with nothing to look for). Hands out the company's name and the phrases.
 */
async function recheckFind(
  task: TaskRow,
  company: { name: string; country: string } | undefined,
  companyBlocked: boolean,
  titles: () => Promise<string[]>,
  policy: () => Promise<NonNullable<Ready["find"]> | null>,
): Promise<{ cancel: CancelCode } | { ready: Ready }> {
  if (!company || companyBlocked) return { cancel: "COMPANY_BLOCKED" };
  if (task.queued_by === null) {
    if (company.country.trim() === "" || isConsentRequired(company.country)) return { cancel: "COMPANY_BLOCKED" };
    const find = await policy();
    return find ? { ready: { find } } : { cancel: "COMPANY_BLOCKED" };
  }
  const title_keywords = await titles();
  if (title_keywords.length === 0) return { cancel: "NO_TITLE_KEYWORDS" };
  return { ready: { find: { company_name: company.name, title_keywords } } };
}

/** Why this queued task may not go now, as the cancel code; null when it may. For a message also the text to hand out. */
async function recheck(store: Store, orgId: string, task: TaskRow, contact: ContactRow, companyBlocked: boolean, company: { country: string } | undefined, autopilot: () => Promise<AutopilotSettingsRow | null>): Promise<{ cancel: CancelCode } | { ready: Ready }> {
  if (companyBlocked) return { cancel: "COMPANY_BLOCKED" };
  // CR-018: a connection request, a message or a conversation read the SYSTEM queued is also refused for a company in Germany or with no known country (the gate holds those at release; the record may have
  // changed since). A person's own task is the person's decision (a company in Germany needs the ticked consent the person gave), and the server's own connection checks are not Autopilot's.
  if (task.queued_by === null && task.kind !== "CHECK_CONNECTION" && company && (company.country.trim() === "" || isConsentRequired(company.country.trim()))) return { cancel: "COMPANY_BLOCKED" };
  if (contact.do_not_contact) return { cancel: "DO_NOT_CONTACT" }; // whatever the kind: nothing more is done for a person who asked to be left alone
  if (task.kind === "CHECK_REPLY") return contact.thread_closed_at === null ? { ready: {} } : { cancel: "THREAD_CLOSED" };
  if (task.kind === "CONNECT") {
    if (task.queued_by === null && !(await hasQualifiedOutreach(store, orgId, contact, linkedinNow()))) return { cancel: "OUTREACH_NOT_QUALIFIED" };
    return contact.connection_state === "REQUEST_QUEUED" ? { ready: {} } : { cancel: "CONTACT_CHANGED" };
  }
  if (task.kind === "CHECK_CONNECTION") return contact.connection_state === "REQUEST_PENDING" || contact.connection_state === "UNKNOWN" ? { ready: {} } : { cancel: "CONTACT_CHANGED" };
  if (contact.connection_state !== "CONNECTED") return { cancel: "NOT_CONNECTED" };
  const draft = task.draft_id ? await store.getDraft(orgId, task.draft_id) : null;
  if (!draft) return { cancel: "DRAFT_CHANGED" };
  if (task.queued_by === null && draft.sequence !== 3 && !(await hasQualifiedOutreach(store, orgId, contact, linkedinNow()))) {
    return { cancel: "OUTREACH_NOT_QUALIFIED" };
  }
  if (task.queued_by === null && draft.sequence !== 3 && !(await hasHighReaderScore(store, orgId, draft.id, draft.version))) {
    return { cancel: "DRAFT_CHANGED" };
  }
  if (draft.sequence === 3) {
    // CR-018 F4: an answer is for an open conversation; one closed after the answer was queued is not written to (the database claim only refuses a closed conversation for a read)
    if (contact.thread_closed_at !== null) return { cancel: "THREAD_CLOSED" };
    // and it goes out only while the system may still answer, with the CURRENT booking link. The Autopilot being off or paused wins first; a task a person queued is checked for the link only (the switch is
    // the system's, the link in the text is the prospect's next click whoever sent it)
    const settings = await autopilot();
    const text = companionText(draft).text;
    if (task.queued_by === null) {
      if (!settings || !settings.enabled || settings.paused) return { cancel: "AUTOPILOT_STOPPED" };
      const problem = answerProblem(settings, text);
      if (problem !== null) return { cancel: problem };
    } else if (!holdsBookingLink(text, settings?.booking_link ?? null)) return { cancel: "LINK_CHANGED" };
  }
  const problem = claimDraftProblem(draft, task);
  if (problem) return { cancel: problem };
  // a follow-up is not written into a conversation that was closed (the person said they are not interested, or asked to stop): the reply machinery closes the thread, and this is the last look before the companion types
  if (draft.sequence === 2 && contact.thread_closed_at !== null) return { cancel: "THREAD_CLOSED" };
  if (draft.sequence === 2 && draft.parent_draft_id) {
    const parent = await store.getOutreachByDraft(orgId, draft.parent_draft_id);
    if (parent && clearsFollowUp(parent.outcome)) return { cancel: "FOLLOW_UP_NOT_NEEDED" };
  }
  const { text, hash } = companionText(draft);
  return { ready: { text, hash, firstMessage: draft.sequence === 1 } };
}

// ---------------------------------------------------------------------------------------------------------------------
// The claim
// ---------------------------------------------------------------------------------------------------------------------

function handedOut(row: TaskRow, contact: Pick<ContactRow, "profile_url"> | null, ready: Ready): ClaimResponse {
  const lease_expires_at = new Date(row.lease_expires_at as string).toISOString();
  if (row.kind === "FIND_CONTACTS") {
    // no contact, no link: the company's name and the job-title phrases only
    const find = ready.find as NonNullable<Ready["find"]>;
    return { task: { task_id: row.id, lease_expires_at, kind: "FIND_CONTACTS", company_name: find.company_name, title_keywords: find.title_keywords, max_results: LINKEDIN_FIND_MAX_CANDIDATES }, reason: null, retry_after_seconds: LINKEDIN_POLL_MIN_SECONDS };
  }
  const base = { task_id: row.id, profile_url: (contact as Pick<ContactRow, "profile_url">).profile_url, lease_expires_at };
  const task: ClaimedTask =
    row.kind === "MESSAGE"
      ? { ...base, kind: "MESSAGE", text: ready.text as string, text_hash: ready.hash as string, ...(ready.profileCheck ? { profile_check: ready.profileCheck } : {}) }
      : row.kind === "CHECK_REPLY"
        ? { ...base, kind: "CHECK_REPLY", max_messages: LINKEDIN_REPLY_MAX_MESSAGES }
        : row.kind === "CONNECT"
          ? { ...base, kind: "CONNECT", ...(ready.profileCheck ? { profile_check: ready.profileCheck } : {}) }
          : { ...base, kind: "CHECK_CONNECTION" };
  return { task, reason: null, retry_after_seconds: LINKEDIN_POLL_MIN_SECONDS };
}

/** The reason to report when queued tasks exist but every kind is held back: the earliest in the contract's order, and the time the first kind may run again. */
function reasonOfBlocks(blocks: Map<TaskKind, LimitBlock>, events: readonly ClaimEvent[], settings: Settings, at: Date): ClaimResponse {
  const reasons = [...blocks.values()].map((b) => b.reason);
  const reason = NO_TASK_REASONS.find((r) => reasons.includes(r as LimitBlock["reason"])) ?? "MIN_GAP";
  return none(reason, retry(nextAllowedAt([...blocks.keys()], events, settings, at), at, RETRY_CAP_SECONDS));
}

/** A local Autopilot run may connect with one contact. A draft ID also permits connection checks and that draft's message. */
export interface CompanionClaimScope {
  contactId: string;
  draftId?: string;
}

export async function claimTask(dev: DeviceContext, input: ClaimRequest, scope?: CompanionClaimScope): Promise<ClaimResponse> {
  const { store, orgId } = dev;
  const at = linkedinNow();
  await housekeeping(store, orgId, await settingsOf(store, orgId), at);
  if (!input.rehearse && !scope) tickFromClaim(store, orgId); // A scoped run must not start the workspace-wide tick.
  // read again: the sweep may have paused the organization (a message whose delivery is unknown, three failures in a row), and this very call must then hand nothing out
  const settings = await settingsOf(store, orgId);

  // 2. why nothing may be handed out at all
  if (!settings.enabled) return none("DISABLED", retry(null, at, 300));
  if (settings.kill_switch) return none("KILL_SWITCH", retry(null, at, 300));
  if (settings.paused) return none("PAUSED", retry(null, at, 300));
  const window = windowStatus(at, settings);
  if (!window.open) return none("OUTSIDE_WINDOW", retry(window.opensAt, at, RETRY_CAP_SECONDS));
  const held = await store.getClaimedTaskOfDevice(orgId, dev.device.id);
  if (held) return none("DEVICE_BUSY", retry(held.lease_expires_at ? new Date(held.lease_expires_at) : null, at, 60));

  const events = await store.listClaimEvents(orgId, new Date(at.getTime() - EVENTS_LOOKBACK_MS).toISOString());
  const queued = scope
    ? (await store.listTasksOfContact(orgId, scope.contactId, ["QUEUED"])).filter(
        (task) => task.kind === "CONNECT" || (scope.draftId !== undefined && (task.kind === "CHECK_CONNECTION" || (task.kind === "MESSAGE" && task.draft_id === scope.draftId))),
      )
    : await store.listTasksInStates(orgId, ["QUEUED"], SWEEP_LIMIT);
  const blocks = new Map<TaskKind, LimitBlock>();
  for (const kind of new Set(queued.map((t) => t.kind))) {
    const block = limitBlock(kind, events, settings.limits, at, settings.timezone);
    if (block) blocks.set(kind, block);
  }
  const candidates = queued.filter((t) => !blocks.has(t.kind)).slice(0, TRY_LIMIT);

  // 3 and 4. the look with fresh data, then the atomic take
  if (candidates.length > 0) {
    const contacts = new Map((await store.getContacts(orgId, candidates.flatMap((t) => (t.contact_id === null ? [] : [t.contact_id])))).map((c) => [c.id, c]));
    const companies = new Map((await store.getCampaignCompanyInfos(orgId, [...new Set(candidates.map((t) => t.company_id))])).map((c) => [c.id, c]));
    let titles: Promise<string[]> | null = null; // read at most once per call, and only when a people search is among the candidates
    const titlesOnce = (): Promise<string[]> => (titles ??= titleKeywordsOfOrg(store, orgId));
    let autopilot: Promise<AutopilotSettingsRow | null> | null = null; // read at most once per call, and only when an answer is among the candidates
    const autopilotOnce = (): Promise<AutopilotSettingsRow | null> => (autopilot ??= store.getAutopilotSettings(orgId));
    for (const task of candidates) {
      const company = companies.get(task.company_id);
      const contact = task.contact_id === null ? null : (contacts.get(task.contact_id) ?? null);
      if (task.kind !== "FIND_CONTACTS" && !contact) continue; // every other kind needs its contact
      const blocked = !company || isCompanyBlocked(company.status);
      const automatic = task.queued_by === null;
      const policy = async () => autopilotContactPolicy(store, orgId, task.company_id, await titlesOnce(), at);
      const verdict = task.kind === "FIND_CONTACTS"
        ? await recheckFind(task, company, blocked, titlesOnce, policy)
        : await recheck(store, orgId, task, contact as ContactRow, blocked, company, autopilotOnce);
      if ("cancel" in verdict) {
        await cancelOpenTask(store, orgId, task, verdict.cancel, at, null);
        continue;
      }
      if (automatic && (task.kind === "CONNECT" || verdict.ready.firstMessage)) {
        if (!input.contact_verification) continue;
        if (contact?.thread_closed_at) {
          await cancelOpenTask(store, orgId, task, "THREAD_CLOSED", at, null);
          continue;
        }
        const profileCheck = await policy();
        if (!profileCheck) {
          await cancelOpenTask(store, orgId, task, "CONTACT_CHANGED", at, null);
          continue;
        }
        verdict.ready.profileCheck = profileCheck;
      }
      const taken = await store.claimTask({ orgId, taskId: task.id, deviceId: dev.device.id, rehearse: input.rehearse, at: at.toISOString(), leaseSeconds: LINKEDIN_LEASE_SECONDS });
      if (taken.ok) {
        if (!input.rehearse) {
          await auditLinkedin(store, orgId, null, "LINKEDIN_TASK_CLAIMED", { type: "linkedin_task", id: taken.row.id }, { kind: taken.row.kind, device_id: dev.device.id, attempt: taken.row.attempts, company_id: taken.row.company_id, contact_id: taken.row.contact_id });
        }
        return handedOut(taken.row, contact, verdict.ready);
      }
      if (taken.reason === "TASK_TAKEN") continue; // another device or a cancel got it first
      if (taken.reason === "DEVICE_REVOKED") throw new ApiError("UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
      return none(taken.reason, retry(null, at, 60)); // the database found a switch or a limit under its lock that this call did not see
    }
  }

  // 5. nothing was handed out: a check of a pending request (never for a rehearsal: it changes nothing)
  if (!input.rehearse && (!scope || scope.draftId !== undefined)) {
    const check = await handOutCheck(dev, settings, events, at, scope?.contactId);
    if (check) return check;
  }
  if (blocks.size > 0) return reasonOfBlocks(blocks, events, settings, at);
  return none("NOTHING_QUEUED", retry(null, at, 60));
}

/** A CHECK_CONNECTION task for the contact whose pending request was looked at longest ago (and not within LINKEDIN_CHECK_MIN_HOURS), made now and handed out at once. */
async function handOutCheck(dev: DeviceContext, settings: Settings, events: readonly ClaimEvent[], at: Date, contactId?: string): Promise<ClaimResponse | null> {
  const { store, orgId } = dev;
  if (limitBlock("CHECK_CONNECTION", events, settings.limits, at, settings.timezone)) return null;
  const contacts = contactId
    ? await store.getContacts(orgId, [contactId])
    : await store.listContactsInStates(orgId, ["REQUEST_PENDING", "UNKNOWN"], 50);
  const pending = contacts.filter((c) =>
    (c.connection_state === "REQUEST_PENDING" || c.connection_state === "UNKNOWN") && checkDue(c.connection_checked_at, LINKEDIN_CHECK_MIN_HOURS, at),
  );
  if (pending.length === 0) return null;
  const companies = new Map((await store.getCampaignCompanyInfos(orgId, [...new Set(pending.map((c) => c.company_id))])).map((c) => [c.id, c]));
  for (const contact of pending.slice(0, 5)) {
    const company = companies.get(contact.company_id);
    if (!company || isCompanyBlocked(company.status)) continue;
    const made = await store.insertTask(orgId, {
      id: randomUUID(),
      kind: "CHECK_CONNECTION",
      state: "QUEUED",
      company_id: contact.company_id,
      contact_id: contact.id,
      draft_id: null,
      draft_version: null,
      text_hash: null,
      follow_up_days: null,
      queued_by: null,
      queued_at: at.toISOString(),
      run_after: null,
    });
    if (!made.ok) continue; // a check of this contact is queued or running already
    const taken = await store.claimTask({ orgId, taskId: made.row.id, deviceId: dev.device.id, rehearse: false, at: at.toISOString(), leaseSeconds: LINKEDIN_LEASE_SECONDS });
    if (taken.ok) {
      await auditLinkedin(store, orgId, null, "LINKEDIN_TASK_CLAIMED", { type: "linkedin_task", id: taken.row.id }, { kind: "CHECK_CONNECTION", device_id: dev.device.id, attempt: taken.row.attempts, company_id: taken.row.company_id, contact_id: taken.row.contact_id, by: "server" });
      return handedOut(taken.row, contact, {});
    }
    if (taken.reason === "DEVICE_REVOKED") throw new ApiError("UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
    if (taken.reason !== "TASK_TAKEN") return none(taken.reason, retry(null, at, 60));
  }
  return null;
}
