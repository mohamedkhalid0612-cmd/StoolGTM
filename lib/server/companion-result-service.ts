/**
 * CR-016 phase E1: what the companion reports back (contract: POST /api/companion/tasks/[id]/result; kickoff E1.5). The device is authenticated by its token (companion-auth.ts); the
 * organization is the device's organization. The server decides what a result MEANS: a result is a code from a fixed list, never free text and never page content.
 *
 * Rules, in the order they are applied:
 *   - another organization's task is 404 (and audited as a cross-organization attempt, with no person: only the device id);
 *   - a task that this device does not hold (not claimed, claimed by another device, or already finished) is 409; the same result sent again for a task this device already finished with
 *     that result is accepted again (a retried request never fails and never records twice); a MESSAGE whose lease ran out is not held any more either (it ended NEEDS_PERSON with
 *     DELIVERY_UNKNOWN in the claim's housekeeping), so a late report for it is refused and a person looks at the conversation;
 *   - a rehearsal: a task handed out as a rehearsal accepts REHEARSED and nothing else. REHEARSED puts it back in the queue and changes nothing else (no audit row). Any other outcome is refused (409,
 *     LINKEDIN_RESULT_REFUSED, reason NOT_REHEARSAL): the device may really have acted, so a MESSAGE ends NEEDS_PERSON with DELIVERY_UNKNOWN (the organization is paused, it is never queued again) and a
 *     CONNECT or CHECK_CONNECTION stays claimed until REHEARSED or its lease runs out. REHEARSED for a task claimed for real is 409 too;
 *   - FAILED for a MESSAGE with TIMEOUT or UNEXPECTED_ERROR is an unknown delivery as well (the failure may come after the Send click): NEEDS_PERSON with DELIVERY_UNKNOWN, the organization is paused, 200;
 *   - a DONE code must fit the task's kind (400); for a message the text hash must be the hash the server handed out. No hash at all is a 400 and the task stays claimed. A DIFFERENT hash means
 *     that something may have gone out with another text: the task ends NEEDS_PERSON with DELIVERY_UNKNOWN (never FAILED: that would let the draft be queued again), the organization is paused, nothing
 *     is recorded as sent, and the answer is 409;
 *   - the effects are applied FIRST and each one is idempotent (a contact's state, a draft's export, the outreach record), and the task moves from CLAIMED to its final state LAST, as one
 *     compare-and-set: the call that wins it writes the audit row. A call that loses it re-reads the task and either accepts a repeat or answers 409.
 *
 * A DELIVERED message records the sent message exactly as a person's "Mark as sent" does (outreach-service.ts `recordMarkedSent`, the same unique key, campaign copy and follow-up date
 * rules), with source `companion`; the draft leaves the product as when copied (draft-companion.ts: APPROVED to EXPORTED). A rest-API client cannot make these steps one database
 * transaction, so they are ordered so that every crash point is safe to retry and none can send the message twice.
 *
 * Every result the server REFUSES from a device with a valid token writes one LINKEDIN_RESULT_REFUSED row: the task id, the device id and a reason from the closed list RESULT_REFUSAL_REASONS
 * (NOT_HELD, KIND_MISMATCH, HASH_MISMATCH, NOT_REHEARSAL). A repeat that is accepted, a rehearsal and a task of another organization write none of it (the last one has its own audit row). A
 * device with an unknown or revoked token never gets here (companion-auth.ts), so it writes nothing.
 *
 * CR-018: a DONE result must also carry exactly what its kind and code allow (`doneShapeFitsKind`: a people search FOUND has 1 to 5 cards, a conversation read NEW_MESSAGES has 1 to 5 texts, nothing
 * else carries either); a mismatch is refused like a wrong code (reason KIND_MISMATCH). FIND_CONTACTS DONE: `processFindResult` (people-service.ts) validates the cards, picks ONE, saves it as a
 * contact and discards the rest; the task row keeps only the companion's code. CHECK_REPLY DONE with NEW_MESSAGES: `processReplyRead` (reply-service.ts) stores, classifies and acts; every CHECK_REPLY
 * DONE (new messages, none, no thread) stamps the contact's `reply_checked_at`. A card and a message text are personal data: they live in memory for the length of this call, reach only the contact
 * row (the one chosen card) or the reply store (the texts), and are never in the task row, an audit row, a log line or an error.
 *
 * Audit details: ids, kinds, result codes and counts. Never a contact's name or link, never the text, never the hash of a person's text beyond "matched or not".
 */
import { addDays, connectionMoveAllowed, doneCodeFitsKind, doneShapeFitsKind, type CompanionResult, type ConnectionState } from "@/lib/contracts";
import {
  LINKEDIN_RESULT_HASH_MESSAGE,
  LINKEDIN_RESULT_KIND_MESSAGE,
  LINKEDIN_RESULT_NOT_HELD_MESSAGE,
  LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE,
  LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE,
} from "@/lib/domain/linkedin-codes";
import type { ResultRefusalReason } from "@/lib/domain/linkedin-codes";
import { zonedDate, type ContactRow, type TaskRow } from "@/lib/domain/linkedin";
import { actAsSystemFor } from "./autopilot-tick-service";
import type { DeviceContext } from "./companion-auth";
import { exportDraftForCompanion } from "./draft-companion";
import { ApiError, notFound } from "./errors";
import {
  auditLinkedin,
  cancelOpenTasksOfContact,
  endConnectWithoutRequest,
  endDeliveryUnknown,
  pauseAfterRepeatedFailures,
  pauseIfRunning,
  releaseWaitingMessages,
  settingsOf,
} from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";
import { recordMarkedSent } from "./outreach-service";
import { processFindResult, recordFindAudit } from "./people-service";
import { processReplyRead } from "./reply-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);
const accepted = { accepted: true as const };

type Settings = Awaited<ReturnType<typeof settingsOf>>;
type NotRehearsal = Exclude<CompanionResult, { outcome: "REHEARSED" }>;

/**
 * FAILED codes that cannot prove a MESSAGE was not sent: the failure may come after the Send click. The server treats FAILED with one of them on a MESSAGE as DELIVERY_UNKNOWN (contract: the comment on
 * FAILURE_CODES). LEASE_LOST is the one failure code that stays FAILED for a MESSAGE: it means the companion noticed its lease had ended and stopped BEFORE it pressed Send (the companion rule, E3: once
 * Send is pressed it reports only DONE or NEEDS_PERSON/DELIVERY_UNKNOWN). A lease that really ran out with no result is ended DELIVERY_UNKNOWN by the server's own sweep in the claim's housekeeping.
 */
const MAY_FOLLOW_SEND: readonly string[] = ["TIMEOUT", "UNEXPECTED_ERROR"];
const failureMayFollowSend = (task: Pick<TaskRow, "kind">, code: string): boolean => task.kind === "MESSAGE" && MAY_FOLLOW_SEND.includes(code);

/** Is this result the one the task already finished with, from the same device? Then it is a repeat: accepted again, nothing done twice. */
function isRepeat(task: TaskRow, deviceId: string, result: CompanionResult): boolean {
  if (task.device_id !== deviceId) return false;
  if (result.outcome === "DONE") return task.state === "COMPLETED" && task.result_code === result.code;
  if (result.outcome === "NEEDS_PERSON") return task.state === "NEEDS_PERSON" && task.needs_person_code === result.code;
  if (result.outcome === "FAILED") {
    if (failureMayFollowSend(task, result.code)) return task.state === "NEEDS_PERSON" && task.needs_person_code === "DELIVERY_UNKNOWN"; // a message's failure ended as an unknown delivery
    return task.state === "FAILED" && task.result_code === result.code;
  }
  return false;
}

/** The compare-and-set that ends the task: it also needs the task to be held by the device that answered. Null when another call changed it first. */
async function finish(store: Store, orgId: string, task: TaskRow, to: "COMPLETED" | "FAILED" | "NEEDS_PERSON", at: Date, patch: { result_code?: string | null; needs_person_code?: string | null; outreach_id?: string | null }): Promise<TaskRow | null> {
  return store.transitionTask(orgId, task.id, ["CLAIMED"], to, { finished_at: at.toISOString(), lease_expires_at: null, ...patch }, task.device_id ?? undefined);
}

/** Writes the audit row of a refused result (ids and the reason code only) and returns the error to throw. */
async function refuse(dev: DeviceContext, task: Pick<TaskRow, "id">, reason: ResultRefusalReason, error: ApiError): Promise<ApiError> {
  await auditLinkedin(dev.store, dev.orgId, null, "LINKEDIN_RESULT_REFUSED", { type: "linkedin_task", id: task.id }, { task_id: task.id, device_id: dev.device.id, reason });
  return error;
}

/** A repeat that lost the race to finish gets its answer from what is stored now. */
async function afterLostRace(dev: DeviceContext, task: TaskRow, result: CompanionResult): Promise<{ accepted: true }> {
  const now = await dev.store.getTask(dev.orgId, task.id);
  if (now && isRepeat(now, dev.device.id, result)) return accepted;
  throw await refuse(dev, task, "NOT_HELD", conflict(LINKEDIN_RESULT_NOT_HELD_MESSAGE));
}

/**
 * The connection state a check or a connect result moves the contact to, when the server's own edges allow it from where the contact is now; the check time is stamped either way. A person's
 * correction made meanwhile (CONNECTED or NOT_CONNECTED set by hand) is never overwritten: no edge, no move.
 */
async function settleContact(store: Store, orgId: string, contact: ContactRow, to: ConnectionState | null, at: Date, extra: { last_request_at?: string | null; checked?: boolean }): Promise<ContactRow> {
  const checked = extra.checked ? { checked_at: at.toISOString() } : {};
  if (to !== null && connectionMoveAllowed(contact.connection_state, to, "server")) {
    const moved = await store.moveConnection(orgId, contact.id, contact.connection_state, to, { changed_at: at.toISOString(), ...checked, ...(extra.last_request_at !== undefined ? { last_request_at: extra.last_request_at } : {}) });
    if (moved) return moved;
    return (await store.getContact(orgId, contact.id)) ?? contact;
  }
  if (extra.checked || extra.last_request_at !== undefined) {
    const patch: { connection_checked_at?: string | null; last_request_at?: string | null } = {};
    if (extra.checked) patch.connection_checked_at = at.toISOString();
    if (extra.last_request_at !== undefined) patch.last_request_at = extra.last_request_at;
    const updated = await store.updateContact(orgId, contact.id, patch);
    if (updated && !("duplicate" in updated)) return updated;
  }
  return contact;
}

// ---------------------------------------------------------------------------------------------------------------------
// DONE
// ---------------------------------------------------------------------------------------------------------------------

async function doneConnect(dev: DeviceContext, task: TaskRow, code: string, settings: Settings, at: Date): Promise<void> {
  const { store, orgId } = dev;
  const contact = task.contact_id === null ? null : await store.getContact(orgId, task.contact_id);
  if (contact) {
    if (code === "ALREADY_CONNECTED") {
      const now = await settleContact(store, orgId, contact, "CONNECTED", at, {});
      if (now.connection_state === "CONNECTED") await releaseWaitingMessages(store, orgId, now, settings.message_wait_days_after_accept, at);
    } else {
      // REQUESTED and ALREADY_PENDING both leave a pending request; the request date starts the 90-day rule and the expiry
      await settleContact(store, orgId, contact, "REQUEST_PENDING", at, { last_request_at: at.toISOString() });
    }
  }
}

async function doneCheck(dev: DeviceContext, task: TaskRow, code: string, settings: Settings, at: Date): Promise<ConnectionState | null> {
  const { store, orgId } = dev;
  const contact = task.contact_id === null ? null : await store.getContact(orgId, task.contact_id);
  if (!contact) return null;
  const to: ConnectionState = code === "ACCEPTED" ? "CONNECTED" : code === "NOT_CONNECTED" ? "NOT_CONNECTED" : code === "UNKNOWN" ? "UNKNOWN" : "REQUEST_PENDING";
  const now = await settleContact(store, orgId, contact, to, at, { checked: true });
  if (now.connection_state === "CONNECTED") await releaseWaitingMessages(store, orgId, now, settings.message_wait_days_after_accept, at);
  if (now.connection_state === "NOT_CONNECTED") await cancelOpenTasksOfContact(store, orgId, contact.id, "NOT_CONNECTED", at, null, ["MESSAGE"]);
  return now.connection_state;
}

/** The message was sent on LinkedIn. Records it as sent (idempotent) and returns the outreach record's id, or null when the draft is in no state a sent message may come from. */
async function deliverMessage(dev: DeviceContext, task: TaskRow, settings: Settings, at: Date): Promise<string | null> {
  const { store, orgId } = dev;
  const draft = task.draft_id ? await store.getDraft(orgId, task.draft_id) : null;
  if (!draft) return null;
  const existing = await store.getOutreachByDraft(orgId, draft.id);
  if (existing) return existing.id; // a person marked it as sent meanwhile, or this result was applied before
  const exported = await exportDraftForCompanion(store, { orgId, actorId: task.queued_by, row: draft, at });
  if (exported.result === "unavailable") return null;
  const sentOn = zonedDate(at, settings.timezone);
  const recorded = await recordMarkedSent(store, {
    orgId,
    actorId: task.queued_by,
    draft: exported.row,
    channel: "linkedin",
    sentOn,
    followUpOn: task.follow_up_days === null ? null : addDays(sentOn, task.follow_up_days),
    source: "companion",
    auditExtra: { task_id: task.id },
  });
  if (recorded.ok) return recorded.row.id;
  return (await store.getOutreachByDraft(orgId, draft.id))?.id ?? null; // a second result at the same moment recorded it first
}

/**
 * A people search finished. The effect first (the server decides and saves the one contact; idempotent: a second look finds that person already saved), then the task moves to COMPLETED as the
 * compare-and-set, and only the call that wins it writes the audit rows and counts the day. The task row keeps only the companion's code.
 */
async function doneFind(dev: DeviceContext, task: TaskRow, result: Extract<CompanionResult, { outcome: "DONE" }>, at: Date): Promise<{ accepted: true }> {
  const { store, orgId } = dev;
  const decision = await processFindResult(store, orgId, { task, cards: result.code === "FOUND" ? (result.candidates ?? []) : [], at });
  const completed = await finish(store, orgId, task, "COMPLETED", at, { result_code: result.code });
  if (!completed) return afterLostRace(dev, task, result);
  await recordFindAudit(store, orgId, task, decision, at);
  return accepted;
}

/**
 * A conversation read finished. NEW_MESSAGES goes to the reply flow (reply-service.ts: store each text once, classify, act); the texts are passed on and not kept here. Every outcome stamps the
 * contact's `reply_checked_at` (the reply step reads it to decide who is due), then the task moves to COMPLETED, and the winner writes the audit row (ids, the code and the NUMBER of texts only).
 */
async function doneReplyRead(dev: DeviceContext, task: TaskRow, result: Extract<CompanionResult, { outcome: "DONE" }>, at: Date): Promise<{ accepted: true }> {
  const { store, orgId, device } = dev;
  const contact = task.contact_id === null ? null : await store.getContact(orgId, task.contact_id);
  const messages = result.code === "NEW_MESSAGES" ? (result.messages ?? []) : [];
  if (contact && messages.length > 0) {
    await actAsSystemFor(store, orgId, (ctx, system) => processReplyRead(ctx, system, { task, contact, messages, at })); // the system works on what was read; the name of the organization is not needed
  }
  if (contact) await store.markReplyChecked(orgId, contact.id, at.toISOString());
  const completed = await finish(store, orgId, task, "COMPLETED", at, { result_code: result.code });
  if (!completed) return afterLostRace(dev, task, result);
  await auditLinkedin(store, orgId, null, "LINKEDIN_CHECK_DONE", { type: "linkedin_task", id: task.id }, { kind: task.kind, company_id: task.company_id, contact_id: task.contact_id, code: result.code, messages: messages.length, device_id: device.id });
  return accepted;
}

async function done(dev: DeviceContext, task: TaskRow, result: Extract<CompanionResult, { outcome: "DONE" }>, at: Date): Promise<{ accepted: true }> {
  const { store, orgId, device } = dev;
  if (!doneCodeFitsKind(task.kind, result.code)) throw await refuse(dev, task, "KIND_MISMATCH", new ApiError("VALIDATION_FAILED", LINKEDIN_RESULT_KIND_MESSAGE, { code: LINKEDIN_RESULT_KIND_MESSAGE }));
  // the cards and the texts a result carries must be exactly what its kind and code allow: a wrong shape is refused like a wrong code (and the task stays claimed)
  if (!doneShapeFitsKind(task.kind, result)) throw await refuse(dev, task, "KIND_MISMATCH", new ApiError("VALIDATION_FAILED", LINKEDIN_RESULT_KIND_MESSAGE, { code: LINKEDIN_RESULT_KIND_MESSAGE }));
  const settings = await settingsOf(store, orgId);
  const target = { type: "linkedin_task" as const, id: task.id };
  const ids = { kind: task.kind, company_id: task.company_id, contact_id: task.contact_id };

  if (task.kind === "MESSAGE") {
    if (result.text_hash === undefined) throw await refuse(dev, task, "HASH_MISMATCH", new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", { text_hash: "The text hash is required for a message." })); // no hash is no match: the task stays claimed
    if (result.text_hash !== task.text_hash) {
      await endDeliveryUnknown(store, orgId, task, at, { heldBy: device.id });
      throw await refuse(dev, task, "HASH_MISMATCH", conflict(LINKEDIN_RESULT_HASH_MESSAGE));
    }
    const outreachId = await deliverMessage(dev, task, settings, at);
    const completed = await finish(store, orgId, task, "COMPLETED", at, { result_code: result.code, outreach_id: outreachId });
    if (!completed) return afterLostRace(dev, task, result);
    await auditLinkedin(store, orgId, null, "LINKEDIN_MESSAGE_DELIVERED", target, {
      ...ids,
      draft_id: task.draft_id,
      draft_version: task.draft_version,
      outreach_id: outreachId,
      outreach_recorded: outreachId !== null,
      follow_up_days: task.follow_up_days,
      device_id: device.id,
    });
    return accepted;
  }

  if (task.kind === "FIND_CONTACTS") return doneFind(dev, task, result, at);
  if (task.kind === "CHECK_REPLY") return doneReplyRead(dev, task, result, at);

  let contactState: ConnectionState | null = null;
  if (task.kind === "CONNECT") await doneConnect(dev, task, result.code, settings, at);
  else contactState = await doneCheck(dev, task, result.code, settings, at);
  const completed = await finish(store, orgId, task, "COMPLETED", at, { result_code: result.code });
  if (!completed) return afterLostRace(dev, task, result);
  if (task.kind === "CONNECT") {
    const action = result.code === "REQUESTED" ? "LINKEDIN_CONNECT_REQUESTED" : result.code === "ALREADY_CONNECTED" ? "LINKEDIN_CONNECTION_ACCEPTED" : "LINKEDIN_CHECK_DONE";
    await auditLinkedin(store, orgId, null, action, target, { ...ids, code: result.code, device_id: device.id });
  } else {
    const action = result.code === "ACCEPTED" ? "LINKEDIN_CONNECTION_ACCEPTED" : "LINKEDIN_CHECK_DONE";
    await auditLinkedin(store, orgId, null, action, target, { ...ids, code: result.code, contact_state: contactState, device_id: device.id });
  }
  return accepted;
}

// ---------------------------------------------------------------------------------------------------------------------
// NEEDS_PERSON and FAILED
// ---------------------------------------------------------------------------------------------------------------------

async function needsPerson(dev: DeviceContext, task: TaskRow, result: Extract<CompanionResult, { outcome: "NEEDS_PERSON" }>, at: Date): Promise<{ accepted: true }> {
  const { store, orgId, device } = dev;
  // First: from this moment nothing more goes out. Then the contact of a connection request that never went out, then the task itself.
  await pauseIfRunning(store, orgId, "NEEDS_PERSON", at, { task_id: task.id, code: result.code });
  if (task.kind === "CONNECT" && task.contact_id !== null) await endConnectWithoutRequest(store, orgId, task.contact_id, at);
  const ended = await finish(store, orgId, task, "NEEDS_PERSON", at, { needs_person_code: result.code });
  if (!ended) return afterLostRace(dev, task, result);
  await auditLinkedin(store, orgId, null, "LINKEDIN_NEEDS_PERSON", { type: "linkedin_task", id: task.id }, { kind: task.kind, code: result.code, company_id: task.company_id, contact_id: task.contact_id, device_id: device.id });
  return accepted;
}

async function failed(dev: DeviceContext, task: TaskRow, result: Extract<CompanionResult, { outcome: "FAILED" }>, at: Date): Promise<{ accepted: true }> {
  const { store, orgId, device } = dev;
  if (failureMayFollowSend(task, result.code)) {
    // FAILED for a message means "I certainly did not send it"; a timeout or an unexpected error cannot say that (it may come after the Send click): an unknown delivery, never FAILED, which would let the draft be queued again
    const ended = await endDeliveryUnknown(store, orgId, task, at, { heldBy: device.id, extra: { reported: result.code } });
    if (!ended) return afterLostRace(dev, task, result);
    return accepted;
  }
  if (task.kind === "CONNECT" && task.contact_id !== null) await endConnectWithoutRequest(store, orgId, task.contact_id, at);
  const ended = await finish(store, orgId, task, "FAILED", at, { result_code: result.code });
  if (!ended) return afterLostRace(dev, task, result);
  await auditLinkedin(store, orgId, null, "LINKEDIN_TASK_FAILED", { type: "linkedin_task", id: task.id }, { kind: task.kind, code: result.code, attempts: task.attempts, company_id: task.company_id, contact_id: task.contact_id, device_id: device.id });
  if (result.code !== "CONTACT_NOT_QUALIFIED") await pauseAfterRepeatedFailures(store, orgId, at);
  return accepted;
}

// ---------------------------------------------------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------------------------------------------------

export async function recordResult(dev: DeviceContext, taskId: string, result: CompanionResult): Promise<{ accepted: true }> {
  const { store, orgId, device } = dev;
  const at = linkedinNow();
  if (!UUID.test(taskId)) throw notFound();
  const task = await store.getTask(orgId, taskId);
  if (!task) {
    if (await store.existsInOtherOrg("linkedin_task", taskId, orgId)) {
      await store.audit({ orgId, actor: null, action: "CROSS_ORG_ACCESS_DENIED", targetType: "linkedin_task", targetId: taskId, details: { device_id: device.id } });
    }
    throw notFound();
  }
  if (task.state !== "CLAIMED" || task.device_id !== device.id) {
    if (isRepeat(task, device.id, result)) return accepted;
    throw await refuse(dev, task, "NOT_HELD", conflict(LINKEDIN_RESULT_NOT_HELD_MESSAGE));
  }
  if (task.rehearsed_at !== null) {
    // A task handed out as a rehearsal accepts the REHEARSED result and nothing else. REHEARSED changes nothing: the task goes back to the queue.
    if (result.outcome === "REHEARSED") {
      const back = await store.transitionTask(orgId, task.id, ["CLAIMED"], "QUEUED", { device_id: null, lease_expires_at: null, rehearsed_at: null }, device.id);
      if (!back) throw await refuse(dev, task, "NOT_HELD", conflict(LINKEDIN_RESULT_NOT_HELD_MESSAGE));
      return accepted;
    }
    // Any other outcome means the device did something for real although it was told to rehearse (it may really have sent the message). A message is then an unknown delivery (never back to the
    // queue: a second claim could send it twice); a connection request or a check stays claimed until the device answers REHEARSED or the lease runs out. Either way: refused, 409, audited.
    if (task.kind === "MESSAGE") await endDeliveryUnknown(store, orgId, task, at, { heldBy: device.id, extra: { rehearsal: true } });
    throw await refuse(dev, task, "NOT_REHEARSAL", conflict(LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE));
  }
  if (result.outcome === "REHEARSED") throw await refuse(dev, task, "NOT_REHEARSAL", conflict(LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE));
  const real: NotRehearsal = result;
  if (real.outcome === "DONE") return done(dev, task, real, at);
  if (real.outcome === "NEEDS_PERSON") return needsPerson(dev, task, real, at);
  return failed(dev, task, real, at);
}
