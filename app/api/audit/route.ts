import { AuditQuery } from "@/lib/contracts/governance";
import { requireRole } from "@/lib/server/auth";
import { listAudit } from "@/lib/server/audit-service";
import { handle, json, parseQuery } from "@/lib/server/http";

/**
 * GET /api/audit?limit&cursor&action&from&to (Admin only; Reviewers and Researchers get 403): the organization's audit log, newest first, paged by a cursor. Details hold ids, words and numbers
 * only (unsafe keys are removed on the server). Reading the log writes no audit row. Milestone 6, FR-LOG-4.
 */
export const GET = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  return json(await listAudit(ctx, parseQuery(req, AuditQuery)));
});
