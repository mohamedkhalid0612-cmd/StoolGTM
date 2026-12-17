/**
 * Milestone 6 (FR-CAP-5, AC34): the ONE read-only guard. A cancelled organization is read-only until `delete_after`: every write is refused with `ORG_READ_ONLY` (409); reads and exports still work.
 *
 * Where it sits (so no route has to remember it):
 *   - a person's request: `resolve` in `auth.ts` (every `requireRole` and `requireUser`) calls `assertWritable` when the request is a write. `handle` in `http.ts` records the HTTP method for the
 *     request (`runWithMethod`), so `resolve` knows a write from a read without each route saying so. The only routes that opt out are named in `auth.ts` (`requireRoleReadOnlyOk`): the cancellation
 *     routes themselves and the export of drafts.
 *   - the companion: `requireDevice` in `companion-auth.ts` (a device of a cancelled organization gets no claim, no heartbeat and no result).
 *   - Autopilot: `tickOrg` in `autopilot-tick-service.ts` skips a cancelled organization (cancelling also pauses it).
 *
 * Privacy rule: the message holds one date and nothing else. No name, no address, no text.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { ApiError } from "./errors";
import type { Store } from "./store";

const methods = new AsyncLocalStorage<string>();

/** Runs `fn` with the HTTP method of the request it serves (`handle` calls this). */
export function runWithMethod<T>(method: string, fn: () => Promise<T>): Promise<T> {
  return methods.run(method.toUpperCase(), fn);
}

/** True when the request being served changes data. No known method (a page render, a test calling a service directly) counts as a read. */
export function isWriteRequest(): boolean {
  const m = methods.getStore();
  return m !== undefined && m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `2027-01-16T10:00:00Z` -> `16 January 2027` (UTC, no locale: the same sentence on every server). */
export function plainDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export const readOnlyMessage = (deleteAfter: string | null): string =>
  deleteAfter === null ? "This organization is cancelled and read-only. You can still export." : `This organization is cancelled and read-only until ${plainDate(deleteAfter)}. You can still export.`;

/** Throws `ORG_READ_ONLY` when the organization is cancelled. A store error is not swallowed: a guard that cannot look fails closed (the request fails, nothing is written). */
export async function assertOrgWritable(store: Pick<Store, "getOrgCancellation">, orgId: string): Promise<void> {
  const c = await store.getOrgCancellation(orgId);
  if (c.cancelled_at !== null) throw new ApiError("ORG_READ_ONLY", readOnlyMessage(c.delete_after));
}

/** True when the organization is cancelled (for the background workers, which skip it instead of failing). */
export async function isOrgCancelled(store: Pick<Store, "getOrgCancellation">, orgId: string): Promise<boolean> {
  return (await store.getOrgCancellation(orgId)).cancelled_at !== null;
}
