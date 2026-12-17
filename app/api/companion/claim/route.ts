import { ClaimRequest } from "@/lib/contracts";
import { claimTask } from "@/lib/server/companion-claim-service";
import { requireDevice } from "@/lib/server/companion-auth";
import { handle, json, parseOptionalBody } from "@/lib/server/http";

/** POST /api/companion/claim (device token only; the body may be empty): hands out the next task, or says why there is none. A rehearsal claim (`rehearse: true`) counts nothing and changes nothing. */
export const POST = handle(async (req: Request) => {
  const dev = await requireDevice(req);
  const input = await parseOptionalBody(req, ClaimRequest);
  return json(await claimTask(dev, input));
});
