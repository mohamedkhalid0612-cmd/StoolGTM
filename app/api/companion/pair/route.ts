import { PairRequest } from "@/lib/contracts";
import { pairDevice } from "@/lib/server/companion-devices-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/companion/pair (no token: the one-time pairing code is the credential): exchanges the code for a device token, shown once. A wrong, used, expired or locked-out code all answer the
 * same 400 sentence. A signed-in session is neither needed nor looked at.
 */
export const POST = handle(async (req: Request) => {
  const input = await parseBody(req, PairRequest);
  return json(await pairDevice(input));
});
