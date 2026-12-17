import { requireRoleReadOnlyOk } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { undoCancellation } from "@/lib/server/org-cancel-service";

/**
 * POST /api/org/cancel/undo (Admin only): ends the read-only time, but only while the 30 days run. It uses `requireRoleReadOnlyOk` because the organization it acts on is, by definition, cancelled.
 * Milestone 6, FR-CAP-5.
 */
export const POST = handle(async () => {
  const ctx = await requireRoleReadOnlyOk("admin");
  return json(await undoCancellation(ctx));
});
