import { requireRole } from "@/lib/server/auth";
import { createPairing } from "@/lib/server/companion-devices-service";
import { handle, json } from "@/lib/server/http";

/** POST /api/linkedin/devices/pairing (Admin): a one-time pairing code that lasts 10 minutes and works once. 201 with the code and its expiry; the server keeps only the code's hash. */
export const POST = handle(async () => {
  const ctx = await requireRole("admin");
  return json(await createPairing(ctx), 201);
});
