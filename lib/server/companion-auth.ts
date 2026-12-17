/**
 * CR-016 phase E1: how the companion proves who it is. A device presents `Authorization: Bearer stc_<64 hex>`; the server hashes it (SHA-256) and looks the hash up. There is no
 * session, no cookie and no organization id in the request: the device row says which organization it belongs to, and every query after this is filtered by that id.
 *
 * This module NEVER calls `currentUser()` and never reads a dashboard session: a signed-in person without a device token gets 401 on every companion route, and a device token gets 401 on
 * every dashboard route (those call `requireRole`, which needs a session). An unknown, malformed or revoked token all answer with the same sentence and write nothing. No token, hash or
 * header ever enters a log line, an error or an audit row.
 */
import { LINKEDIN_PAIRING_INVALID_MESSAGE } from "@/lib/contracts";
import { LINKEDIN_DEVICE_UNKNOWN_MESSAGE } from "@/lib/domain/linkedin-codes";
import { bearerTokenOf, hashDeviceToken, type DeviceRow } from "@/lib/domain/linkedin";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import { linkedinNow } from "./linkedin-clock";
import { assertOrgWritable } from "./read-only-guard";
import type { Store } from "./store";

export interface DeviceContext {
  /** The organization the device is paired with: the only organization this call may read or write. */
  orgId: string;
  device: DeviceRow;
  store: Store;
}

const unauthenticated = (): ApiError => new ApiError("UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);

/** The paired, not revoked device behind this request, or 401. Stamps `last_seen_at` on every accepted call. */
export async function requireDevice(req: Request): Promise<DeviceContext> {
  const token = bearerTokenOf(req.headers.get("authorization"));
  if (token === null) throw unauthenticated();
  const { store } = await getDeps();
  const device = await store.findDeviceByTokenHash(hashDeviceToken(token));
  if (!device || device.revoked_at !== null) throw unauthenticated();
  // M6: a cancelled organization is read-only, so its devices get no claim, no heartbeat and no result (ORG_READ_ONLY); nothing is stamped either.
  await assertOrgWritable(store, device.org_id);
  await store.touchDevice(device.org_id, device.id, linkedinNow().toISOString());
  return { orgId: device.org_id, device, store };
}

/** The answer for a wrong, used, expired or locked-out pairing code: always this one sentence, so a guess learns nothing. */
export const pairingInvalid = (): ApiError => new ApiError("VALIDATION_FAILED", LINKEDIN_PAIRING_INVALID_MESSAGE);
