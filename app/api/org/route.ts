import { CreateOrgInput } from "@/lib/contracts";
import { requireAuthenticated } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { createOrganization } from "@/lib/server/services";

/** POST /api/org: first sign-in creates the organization; caller becomes admin. */
export const POST = handle(async (req: Request) => {
  const { user } = await requireAuthenticated();
  const input = await parseBody(req, CreateOrgInput);
  return json(await createOrganization(user, input), 201);
});
