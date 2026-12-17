import { ExportDraftsInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRoleReadOnlyOk } from "@/lib/server/auth";
import { exportDrafts } from "@/lib/server/draft-service";
import { handle, parseBody } from "@/lib/server/http";

/**
 * POST /api/drafts/export (Reviewer or Admin): a CSV of the chosen APPROVED (or already EXPORTED) drafts of THIS organization. All or nothing: an id of another
 * organization is 404, an id in a wrong state is 409 and nothing is exported. Company level only, formulas neutralised. This does not approve anything. It still works for a cancelled (read-only) organization: exports are allowed then (M6).
 */
export const POST = handle(async (req: Request) => {
  const session = await requireRoleReadOnlyOk(...DRAFT_REVIEWER_ROLES);
  const input = await parseBody(req, ExportDraftsInput);
  const out = await exportDrafts(session, input);
  return new Response(out.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${out.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
