import { CancelOrgInput } from "@/lib/contracts/governance";
import { requireRoleReadOnlyOk, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { cancelOrganization, getCancellation } from "@/lib/server/org-cancel-service";

/** GET /api/org/cancel (every role): is the organization active or read-only, and until when. Milestone 6, FR-CAP-5. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getCancellation(ctx));
});

/**
 * POST /api/org/cancel (Admin only): the second confirmation is the typed phrase. The organization becomes read-only for 30 days, Autopilot is paused and the LinkedIn tasks no device holds are
 * cancelled. Pressing it again is safe (it finishes what was cut short). It uses `requireRoleReadOnlyOk` because it must answer for an organization that is already cancelled.
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRoleReadOnlyOk("admin");
  await parseBody(req, CancelOrgInput); // the typed phrase: the second confirmation
  return json(await cancelOrganization(ctx));
});
