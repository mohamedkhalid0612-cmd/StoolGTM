/**
 * Milestone 6 (FR-CAP-5, AC34): cancelling an organization. The Admin confirms twice (opens the dialog and presses Continue, then types `CANCEL_PHRASE`; the route's schema checks the phrase).
 * The organization is then read-only for `CANCELLATION_READ_ONLY_DAYS` days: every write is refused with `ORG_READ_ONLY` (`read-only-guard.ts`), reads and exports still work, and an Admin can undo
 * it until the date. After the date the retention job (WS-BE-3) deletes everything and keeps one deletion record.
 *
 * What cancelling does, in this order: (1) sets `cancelled_at` and `delete_after` with ONE compare-and-set (two Admins cancelling together cancel once); (2) pauses Autopilot when it has settings that are
 * not paused (the tick and the companion stop for a cancelled organization anyway; the pause makes the screens say so and survives an undo, so nothing starts running again by itself); (3) cancels every LinkedIn
 * task no device holds yet, whoever queued it (a task a device already holds finishes: it may already be on its way). Steps 2 and 3 run again on a repeated POST (they are idempotent), so a cancellation
 * that was cut short by an error is finished by pressing the button again. ONE audit row `ORG_CANCELLED` is written by the call that cancelled, with counts only.
 *
 * Privacy rule: the audit rows and the views hold ids, dates, numbers and fixed words only. No name, no address, no text.
 */
import { CANCELLATION_READ_ONLY_DAYS, type CancellationView } from "@/lib/contracts/governance";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import { kindOf } from "./autopilot-core";
import { linkedinNow } from "./linkedin-clock";
import { cancelOpenTask } from "./linkedin-core";
import type { Store } from "./store";

export const CANCEL_ADMIN_ONLY_MESSAGE = "Only an Admin can cancel or restore the organization.";
export const CANCEL_NOT_CANCELLED_MESSAGE = "The organization is not cancelled.";
export const CANCEL_TOO_LATE_MESSAGE = "The 30 days are over, so the cancellation can no longer be undone.";

/** The sweep of waiting LinkedIn tasks: a page of this many, at most this many pages in one call (more are cleared by pressing the button again). */
const TASK_PAGE = 200;
const TASK_ROUNDS = 10;
const DAY_MS = 24 * 3_600_000;

const requireAdmin = (ctx: SessionContext): void => {
  if (!ctx.roles.includes("admin")) throw new ApiError("FORBIDDEN", CANCEL_ADMIN_ONLY_MESSAGE);
};

export function cancellationViewOf(c: { cancelled_at: string | null; delete_after: string | null }): CancellationView {
  if (c.cancelled_at === null || c.delete_after === null) return { state: "ACTIVE", cancelled_at: null, delete_after: null };
  return { state: "READ_ONLY", cancelled_at: new Date(c.cancelled_at).toISOString(), delete_after: new Date(c.delete_after).toISOString() };
}

/** GET /api/org/cancel (every role). */
export async function getCancellation(ctx: SessionContext): Promise<CancellationView> {
  const { store } = await getDeps();
  return cancellationViewOf(await store.getOrgCancellation(ctx.org.id));
}

/** Cancels every task no device holds yet. The number cancelled. Idempotent. */
async function cancelWaitingTasks(store: Store, orgId: string, at: Date): Promise<number> {
  let cancelled = 0;
  for (let round = 0; round < TASK_ROUNDS; round += 1) {
    const open = await store.listUnclaimedTasks(orgId, TASK_PAGE);
    for (const task of open) if (await cancelOpenTask(store, orgId, task, "ORG_CANCELLED", at, null, true)) cancelled += 1;
    if (open.length < TASK_PAGE) break; // a short page was everything there was
  }
  return cancelled;
}

/** Pauses Autopilot when the organization has settings that are not paused. True when this call paused it. Never creates a settings row. */
async function pauseAutopilot(store: Store, orgId: string, by: string, at: string): Promise<boolean> {
  const settings = await store.getAutopilotSettings(orgId);
  if (!settings || settings.paused) return false;
  await store.setAutopilotPause(orgId, { reason: "MANUAL" }, by, at);
  return true;
}

/** POST /api/org/cancel (Admin; allowed while cancelled, then it only finishes the sweeps). The route has already checked the typed phrase (`CancelOrgInput`). */
export async function cancelOrganization(ctx: SessionContext): Promise<CancellationView> {
  requireAdmin(ctx);
  const { store } = await getDeps();
  const orgId = ctx.org.id;
  const now = linkedinNow();
  const won = await store.markOrgCancelled(orgId, now.toISOString(), new Date(now.getTime() + CANCELLATION_READ_ONLY_DAYS * DAY_MS).toISOString());
  const view = cancellationViewOf(await store.getOrgCancellation(orgId));

  let autopilotPaused = false;
  let tasksCancelled = 0;
  try {
    autopilotPaused = await pauseAutopilot(store, orgId, ctx.user.id, now.toISOString());
    tasksCancelled = await cancelWaitingTasks(store, orgId, now);
  } catch (e) {
    // The organization IS cancelled (the writes are already refused). A repeated POST finishes the sweeps. Only the kind of the error is logged.
    console.warn(`Cancellation: a sweep could not finish (${kindOf(e)}).`);
    if (won) await auditCancelled(store, ctx, view, autopilotPaused, tasksCancelled);
    throw new ApiError("CONFLICT", "The organization is cancelled, but some waiting work could not be stopped yet. Press the button again to finish.");
  }
  if (won) await auditCancelled(store, ctx, view, autopilotPaused, tasksCancelled);
  return view;
}

async function auditCancelled(store: Store, ctx: SessionContext, view: CancellationView, autopilotPaused: boolean, tasksCancelled: number): Promise<void> {
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: "ORG_CANCELLED",
    targetType: "organization",
    targetId: ctx.org.id,
    details: { delete_after: view.delete_after, autopilot_paused: autopilotPaused, tasks_cancelled: tasksCancelled },
  });
}

/** POST /api/org/cancel/undo (Admin; only while the 30 days run). Autopilot stays paused: an Admin resumes it on purpose. Cancelled tasks stay cancelled. */
export async function undoCancellation(ctx: SessionContext): Promise<CancellationView> {
  requireAdmin(ctx);
  const { store } = await getDeps();
  const orgId = ctx.org.id;
  const now = linkedinNow().toISOString();
  const current = await store.getOrgCancellation(orgId);
  if (current.cancelled_at === null) throw new ApiError("CONFLICT", CANCEL_NOT_CANCELLED_MESSAGE);
  if (current.delete_after !== null && Date.parse(current.delete_after) <= Date.parse(now)) throw new ApiError("CONFLICT", CANCEL_TOO_LATE_MESSAGE);
  if (await store.clearOrgCancel(orgId, now)) {
    await store.audit({ orgId, actor: ctx.user.id, action: "ORG_CANCEL_UNDONE", targetType: "organization", targetId: orgId, details: { cancelled_at: new Date(current.cancelled_at).toISOString() } });
    return cancellationViewOf({ cancelled_at: null, delete_after: null });
  }
  // Another Admin undid it first, or the date passed in this moment: say what is true now.
  const after = await store.getOrgCancellation(orgId);
  if (after.cancelled_at === null) return cancellationViewOf(after);
  throw new ApiError("CONFLICT", CANCEL_TOO_LATE_MESSAGE);
}
