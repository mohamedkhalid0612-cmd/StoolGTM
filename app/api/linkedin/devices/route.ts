import { requireRole } from "@/lib/server/auth";
import { listDevices } from "@/lib/server/companion-devices-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/linkedin/devices (Admin): the organization's paired devices, newest first, revoked ones included. No token or hash is ever returned. */
export const GET = handle(async () => {
  const ctx = await requireRole("admin");
  return json(await listDevices(ctx));
});
