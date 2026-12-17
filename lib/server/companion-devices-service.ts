/**
 * CR-016 phase E1: pairing and devices (contract: POST /api/linkedin/devices/pairing, GET /api/linkedin/devices, DELETE /api/linkedin/devices/[id], and the device's own POST
 * /api/companion/pair and POST /api/companion/heartbeat). An Admin creates a one-time code (10 minutes, used once); the companion exchanges it for a device token that is shown ONCE and
 * stored only as its SHA-256. Nothing here ever logs, audits or returns a stored hash, and the pairing code and the token never enter an audit row, a log line or an error.
 */
import { randomUUID } from "node:crypto";
import {
  LINKEDIN_API_VERSION,
  LINKEDIN_PAIRING_TTL_MINUTES,
  LINKEDIN_POLL_MIN_SECONDS,
  type DeviceList,
  type DeviceView,
  type HeartbeatResponse,
  type PairRequest,
  type PairResponse,
  type PairingCreated,
} from "@/lib/contracts";
import { companionStateOf, effectiveSettings, generateDeviceToken, generatePairingCode, hashDeviceToken, hashPairingCode, toDeviceView } from "@/lib/domain/linkedin";
import type { SessionContext } from "./auth";
import { pairingInvalid, type DeviceContext } from "./companion-auth";
import { isOrgCancelled } from "./read-only-guard";
import { getDeps } from "./deps";
import { notFound } from "./errors";
import { auditLinkedin } from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/linkedin/devices/pairing (Admin). A new one-time code, valid for LINKEDIN_PAIRING_TTL_MINUTES. The code is in this answer only: the server keeps its hash. */
export async function createPairing(ctx: SessionContext): Promise<PairingCreated> {
  const { store } = await getDeps();
  const at = linkedinNow();
  const code = generatePairingCode();
  const expiresAt = new Date(at.getTime() + LINKEDIN_PAIRING_TTL_MINUTES * 60_000).toISOString();
  const id = randomUUID();
  await store.insertPairing(ctx.org.id, { id, code_hash: hashPairingCode(code), created_by: ctx.user.id, created_at: at.toISOString(), expires_at: expiresAt });
  await auditLinkedin(store, ctx.org.id, ctx.user.id, "LINKEDIN_PAIRING_CREATED", { type: "companion_pairing", id }, { expires_at: expiresAt });
  return { code, expires_at: expiresAt };
}

/** GET /api/linkedin/devices (Admin): the organization's devices, newest first, revoked ones included (they say when). */
export async function listDevices(ctx: SessionContext): Promise<DeviceList> {
  const { store } = await getDeps();
  return { devices: (await store.listDevices(ctx.org.id)).map(toDeviceView) };
}

/** DELETE /api/linkedin/devices/[id] (Admin): revokes the device at once (its next call is 401). Revoking a revoked device answers the same view. Another organization's device is 404. */
export async function revokeDevice(ctx: SessionContext, id: string): Promise<DeviceView> {
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const device = await store.getDevice(ctx.org.id, id);
  if (!device) {
    if (await store.existsInOtherOrg("companion_device", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "companion_device", targetId: id });
    }
    throw notFound();
  }
  const revoked = await store.revokeDevice(ctx.org.id, id, linkedinNow().toISOString());
  if (!revoked) return toDeviceView((await store.getDevice(ctx.org.id, id)) ?? device); // revoked a moment ago
  await auditLinkedin(store, ctx.org.id, ctx.user.id, "LINKEDIN_DEVICE_REVOKED", { type: "companion_device", id }, { device_id: id });
  return toDeviceView(revoked);
}

/**
 * POST /api/companion/pair (no token: the one-time code is the credential). A wrong, used, expired or locked-out code all answer with the same 400 sentence. The wrong codes are counted in the
 * database, so the lock-out holds across servers. The token is returned once; only its SHA-256 is stored.
 */
export async function pairDevice(input: PairRequest): Promise<PairResponse> {
  const { store } = await getDeps();
  const token = generateDeviceToken();
  const paired = await store.completePairing({ codeHash: hashPairingCode(input.code), tokenHash: hashDeviceToken(token), label: input.label, at: linkedinNow().toISOString() });
  if (!paired.ok) throw pairingInvalid();
  // M6: a code made before the organization was cancelled is useless once it is (read-only for 30 days): the device that was just made is revoked at once and the caller gets the same sentence as for a wrong code
  if (await isOrgCancelled(store, paired.device.org_id)) {
    await store.revokeDevice(paired.device.org_id, paired.device.id, linkedinNow().toISOString());
    throw pairingInvalid();
  }
  await auditLinkedin(store, paired.device.org_id, paired.device.paired_by, "LINKEDIN_DEVICE_PAIRED", { type: "companion_device", id: paired.device.id }, { device_id: paired.device.id });
  return { device_id: paired.device.id, token, api_version: LINKEDIN_API_VERSION };
}

/** POST /api/companion/heartbeat: the server's time, why the companion is idle (or ACTIVE) and how often it may ask for work. */
export async function heartbeat(dev: DeviceContext): Promise<HeartbeatResponse> {
  const settings = effectiveSettings(await dev.store.getLinkedinSettings(dev.orgId));
  return { server_time: linkedinNow().toISOString(), state: companionStateOf(settings), api_version: LINKEDIN_API_VERSION, min_poll_seconds: LINKEDIN_POLL_MIN_SECONDS };
}
