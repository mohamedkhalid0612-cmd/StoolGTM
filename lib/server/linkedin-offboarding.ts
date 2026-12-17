/**
 * CR-016 phase E4 (back end), M5b-I24: what a person leaving an organization leaves behind on the LinkedIn side. When an Admin removes a member (DELETE /api/members/[userId]) the server runs
 * ONE SWEEP twice, once before and once after the membership ends:
 *   1. every pairing code that person created and nobody redeemed yet is removed (a code on their screen is a credential: whoever redeems it gets a device in this organization, paired as them),
 *   2. every companion device that person paired is revoked (one statement; the device's next call is 401, exactly as if an Admin had revoked it), and
 *   3. the tasks that person queued that no device holds yet (QUEUED and WAITING_FOR_CONNECTION) are cancelled; a cancelled connection request puts its contact back to NOT_CONNECTED. A task a
 *      device has CLAIMED is left to finish: it may already be on its way to LinkedIn, and the lease rules end it if the device was one of the revoked ones.
 * The first sweep FAILS CLOSED: if it cannot finish (a database error, or more waiting tasks than one removal clears) it throws, the membership is not ended and the Admin can run the removal again
 * (a sweep is idempotent). The second sweep runs after `removeMember` succeeded and must NEVER fail the removal: it catches what a code redeemed, a device paired or a task queued in the moments
 * between the two (the person was still a member until then, and the database function that pairs a device does not look at membership); if it fails, the removal stands and the fixed warning is
 * logged (the error's NAME only, never its text, which could hold anything).
 * Then ONE summary audit row with counts only (`devices_revoked`, `tasks_cancelled`, `pairings_expired`, both sweeps added up): no contact id, no name, no link, no task id, no device id. A removal
 * that touched nothing on the LinkedIn side writes no row (most organizations never switch the companion on, and an empty row on every removal would only add noise).
 *
 * The organization id is the verified one of the Admin's session; the person is the member being removed, who must be a member of that organization (the caller has checked). Every query filters
 * by both. Nothing here reads a contact's name or profile link or a message text.
 *
 * KNOWN LIMIT, needs a migration to close (not written): `companion_pair_device` does not check that the code's creator is still a member, so a code redeemed in the very moment between the
 * second sweep's last statement and the end of this request would give a removed person's device. The window is milliseconds long and the next sweep of the same person (an Admin retry) or an Admin's
 * revoke closes it; the proper fix is a membership check inside that function.
 */
import { ApiError } from "./errors";
import { LINKEDIN_OFFBOARDED_ACTION } from "@/lib/domain/linkedin-codes";
import { linkedinNow } from "./linkedin-clock";
import { cancelOpenTask } from "./linkedin-core";
import type { Store } from "./store";

/** How many tasks one look takes, and how many looks at most: the most one removal clears (a person never queues thousands: the daily limits cap what the companion can do). */
export const OFFBOARD_PAGE = 200;
export const OFFBOARD_ROUNDS = 10;
export const OFFBOARD_MAX_TASKS = OFFBOARD_PAGE * OFFBOARD_ROUNDS;

export const OFFBOARD_TOO_MANY_MESSAGE = "This person has more LinkedIn tasks waiting than one removal can clear. Run the removal again to continue.";

export interface Offboarded {
  devices_revoked: number;
  tasks_cancelled: number;
  pairings_expired: number;
}

const plus = (a: Offboarded, b: Offboarded): Offboarded => ({
  devices_revoked: a.devices_revoked + b.devices_revoked,
  tasks_cancelled: a.tasks_cancelled + b.tasks_cancelled,
  pairings_expired: a.pairings_expired + b.pairings_expired,
});
const kindOf = (e: unknown): string => (e instanceof ApiError ? `${e.name}:${e.code}` : e instanceof Error ? e.name : "unknown");

/**
 * One sweep (see the header). Idempotent: a second call finds nothing to do. Throws when it cannot finish: a store error, or tasks still waiting after OFFBOARD_ROUNDS full looks (a CONFLICT, so
 * the Admin is told to run the removal again; what was cancelled stays cancelled and the next run continues).
 */
export async function sweepLinkedinMember(store: Store, orgId: string, userId: string, at: Date = linkedinNow()): Promise<Offboarded> {
  const pairings = await store.expirePairingsCreatedBy(orgId, userId, at.toISOString());
  const devices = await store.revokeDevicesPairedBy(orgId, userId, at.toISOString());
  let cancelled = 0;
  let drained = false;
  for (let round = 0; round < OFFBOARD_ROUNDS && !drained; round += 1) {
    const open = await store.listTasksQueuedBy(orgId, userId, ["QUEUED", "WAITING_FOR_CONNECTION"], OFFBOARD_PAGE);
    for (const task of open) if (await cancelOpenTask(store, orgId, task, "QUEUER_REMOVED", at, null, true)) cancelled += 1;
    drained = open.length < OFFBOARD_PAGE; // a short page is everything there was; a task a device took meanwhile is no longer in these states
  }
  // every look was a full page: look once more, and refuse to go on if anything is left (the member would keep tasks that run after they were removed)
  if (!drained && (await store.listTasksQueuedBy(orgId, userId, ["QUEUED", "WAITING_FOR_CONNECTION"], 1)).length > 0) throw new ApiError("CONFLICT", OFFBOARD_TOO_MANY_MESSAGE);
  return { devices_revoked: devices.length, tasks_cancelled: cancelled, pairings_expired: pairings };
}

/** The first sweep, BEFORE the membership ends. Throws when it cannot finish (see `sweepLinkedinMember`); writes nothing to the audit log (the row comes from `finishLinkedinOffboarding`). */
export async function offboardLinkedinMember(store: Store, orgId: string, userId: string, at: Date = linkedinNow()): Promise<Offboarded> {
  return sweepLinkedinMember(store, orgId, userId, at);
}

/**
 * AFTER the membership ended: the second sweep (never throws: a failure is the fixed warning and the first sweep's counts stand), then the one audit row with the two sweeps' counts added up
 * (none when nothing was touched). `actor` is the Admin who removed the member. Never throws: the removal has happened and must be answered as done.
 */
export async function finishLinkedinOffboarding(store: Store, orgId: string, userId: string, actor: string | null, first: Offboarded): Promise<Offboarded> {
  let total = first;
  try {
    total = plus(first, await sweepLinkedinMember(store, orgId, userId));
  } catch (e) {
    console.warn(`LinkedIn offboarding: the second sweep failed: ${kindOf(e)}`);
  }
  if (total.devices_revoked > 0 || total.tasks_cancelled > 0 || total.pairings_expired > 0) {
    try {
      await store.audit({ orgId, actor, action: LINKEDIN_OFFBOARDED_ACTION, details: { devices_revoked: total.devices_revoked, tasks_cancelled: total.tasks_cancelled, pairings_expired: total.pairings_expired } });
    } catch (e) {
      console.warn(`LinkedIn offboarding: the audit row could not be written: ${kindOf(e)}`);
    }
  }
  return total;
}
