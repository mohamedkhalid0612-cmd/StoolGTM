/**
 * GET /api/usage (all roles, own organization only): the organization's usage against its limits (Milestone 6, FR-CAP-1 to FR-CAP-3). Numbers and fixed sentences only; never a name,
 * a link, an address or a text. The organization is the session's, never from input.
 */
import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getUsageView } from "@/lib/server/usage-service";

export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getUsageView(ctx));
});
