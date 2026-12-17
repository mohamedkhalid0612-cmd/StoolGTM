/**
 * CR-016 phase E1: the small steps the LinkedIn services share (audit, ending a task, releasing waiting messages, pausing). Every function takes the verified organization id and the store;
 * none reads a session or a device, so a person's request and a device's request use the same code and cannot drift apart.
 *
 * Audit (the contract's rule): details hold ids, kinds, states, result codes and counts ONLY. Never a contact's name or profile link, never the message text, never a token or a pairing
 * code. Every function below builds its details from ids and codes only, and the tests read every audit row back and search it for the personal data they typed in.
 */
import { LINKEDIN_FAILURES_TO_PAUSE, type LinkedinAuditAction, type PauseReason, type TaskKind } from "@/lib/contracts";
import { effectiveSettings, runAfterOf, type ContactRow, type TaskRow } from "@/lib/domain/linkedin";
import type { CancelCode } from "@/lib/domain/linkedin-codes";
import type { Store } from "./store";

export type LinkedinTarget = "linkedin_settings" | "linkedin_contact" | "linkedin_task" | "companion_device" | "companion_pairing";

export async function auditLinkedin(
  store: Store,
  orgId: string,
  actor: string | null,
  action: LinkedinAuditAction,
  target: { type: LinkedinTarget; id: string } | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  await store.audit({ orgId, actor, action, ...(target ? { targetType: target.type, targetId: target.id } : {}), details });
}

/** The organization's settings, or the defaults (switched off) when it never saved any. */
export async function settingsOf(store: Store, orgId: string) {
  return effectiveSettings(await store.getLinkedinSettings(orgId));
}

/**
 * A MESSAGE that may or may not be in the person's inbox (its lease ran out with no result, or the companion reported a hash that is not the one it was given): it is NEVER queued again. First
 * nothing more goes out (the organization is paused with reason NEEDS_PERSON; the first pause reason stays), then the task ends NEEDS_PERSON with DELIVERY_UNKNOWN (a compare-and-set from CLAIMED, so
 * a result that arrived meanwhile wins and nothing is written twice), then one LINKEDIN_NEEDS_PERSON audit row with ids and the code only (`extra`: fixed codes or flags, never a text). The attempt
 * is not used again and the task keeps the device that held it (a rehearsal mark is cleared: the database allows `rehearsed_at` on a CLAIMED task only). `heldBy`: the device that must hold the task
 * for the move to happen (the compare-and-set also needs it). True when this call ended the task.
 */
export async function endDeliveryUnknown(
  store: Store,
  orgId: string,
  t: Pick<TaskRow, "id" | "kind" | "company_id" | "contact_id" | "device_id">,
  at: Date,
  opts: { extra?: Record<string, unknown>; heldBy?: string } = {},
): Promise<boolean> {
  await pauseIfRunning(store, orgId, "NEEDS_PERSON", at, { task_id: t.id, code: "DELIVERY_UNKNOWN" });
  const ended = await store.transitionTask(orgId, t.id, ["CLAIMED"], "NEEDS_PERSON", { finished_at: at.toISOString(), lease_expires_at: null, needs_person_code: "DELIVERY_UNKNOWN", rehearsed_at: null }, opts.heldBy);
  if (!ended) return false;
  await auditLinkedin(store, orgId, null, "LINKEDIN_NEEDS_PERSON", { type: "linkedin_task", id: t.id }, { kind: t.kind, code: "DELIVERY_UNKNOWN", company_id: t.company_id, contact_id: t.contact_id, device_id: t.device_id, ...opts.extra });
  return true;
}

/** A connect task that ended without a request leaves its contact REQUEST_QUEUED: the contact goes back to NOT_CONNECTED (a compare-and-set, so it never overwrites a newer state). */
export async function endConnectWithoutRequest(store: Store, orgId: string, contactId: string, at: Date): Promise<void> {
  await store.moveConnection(orgId, contactId, "REQUEST_QUEUED", "NOT_CONNECTED", { changed_at: at.toISOString() });
}

/**
 * Cancels a task that has not been claimed (QUEUED or waiting) with a fixed code. A compare-and-set: false when another call changed it first. A cancelled connect task puts its contact
 * back to NOT_CONNECTED. `actor` is the person who cancelled it, or null when the server did. `quiet`: no audit row for this task (a sweep that cancels many writes ONE summary row with
 * the count instead; the task itself keeps its result code).
 */
export async function cancelOpenTask(store: Store, orgId: string, task: Pick<TaskRow, "id" | "kind" | "company_id" | "contact_id" | "state">, code: CancelCode, at: Date, actor: string | null, quiet = false): Promise<boolean> {
  const done = await store.transitionTask(orgId, task.id, ["QUEUED", "WAITING_FOR_CONNECTION"], "CANCELLED", { finished_at: at.toISOString(), result_code: code, run_after: null });
  if (!done) return false;
  if (task.kind === "CONNECT" && task.contact_id !== null) await endConnectWithoutRequest(store, orgId, task.contact_id, at); // a people search (CR-018) has no contact
  if (quiet) return true;
  await auditLinkedin(store, orgId, actor, "LINKEDIN_TASK_CANCELLED", { type: "linkedin_task", id: task.id }, { kind: task.kind, code, company_id: task.company_id, contact_id: task.contact_id, ...(actor === null ? { by: "server" } : {}) });
  return true;
}

/** Cancels the contact's unclaimed tasks of these kinds (all kinds when none is named). The number cancelled. `quiet`: no audit row per task (see `cancelOpenTask`). */
export async function cancelOpenTasksOfContact(store: Store, orgId: string, contactId: string, code: CancelCode, at: Date, actor: string | null, kinds?: readonly TaskKind[], quiet = false): Promise<number> {
  const open = await store.listTasksOfContact(orgId, contactId, ["QUEUED", "WAITING_FOR_CONNECTION"]);
  let n = 0;
  for (const t of open) {
    if (kinds && !kinds.includes(t.kind)) continue;
    if (await cancelOpenTask(store, orgId, t, code, at, actor, quiet)) n += 1;
  }
  return n;
}

/**
 * The contact is CONNECTED: every message that waits for the connection gets its earliest run time (the acceptance time plus the wait after acceptance), and becomes QUEUED when that
 * time has come. Idempotent. The number made QUEUED.
 */
export async function releaseWaitingMessages(store: Store, orgId: string, contact: Pick<ContactRow, "id" | "connection_changed_at">, waitDays: number, at: Date): Promise<number> {
  const waiting = await store.listTasksOfContact(orgId, contact.id, ["WAITING_FOR_CONNECTION"]);
  const runAfter = runAfterOf(contact.connection_changed_at ?? at.toISOString(), waitDays);
  let queued = 0;
  for (const t of waiting) {
    if (t.kind !== "MESSAGE") continue;
    const due = at.getTime() >= Date.parse(runAfter);
    const moved = await store.transitionTask(orgId, t.id, ["WAITING_FOR_CONNECTION"], due ? "QUEUED" : "WAITING_FOR_CONNECTION", { run_after: runAfter });
    if (moved && due) queued += 1;
  }
  return queued;
}

/**
 * Pauses the organization's sending for this reason, unless it is paused already (the first reason stays). Audits `LINKEDIN_PAUSED` only when this call paused it. True when it did.
 * `details` are ids and codes only.
 */
export async function pauseIfRunning(store: Store, orgId: string, reason: PauseReason, at: Date, details: Record<string, unknown> = {}): Promise<boolean> {
  const paused = await store.pauseLinkedinIfRunning(orgId, reason, at.toISOString());
  if (paused) await auditLinkedin(store, orgId, null, "LINKEDIN_PAUSED", null, { reason, ...details });
  return paused;
}

/** Three tasks in a row that FAILED (the three that a device finished most recently) pause the organization's sending (D6). Best effort after a failure: it never throws for a missing row. */
export async function pauseAfterRepeatedFailures(store: Store, orgId: string, at: Date): Promise<boolean> {
  const states = await store.recentWorkedStates(orgId, LINKEDIN_FAILURES_TO_PAUSE);
  if (states.length < LINKEDIN_FAILURES_TO_PAUSE || !states.every((s) => s === "FAILED")) return false;
  return pauseIfRunning(store, orgId, "REPEATED_FAILURES", at, { failures: LINKEDIN_FAILURES_TO_PAUSE });
}
