import { UploadListInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { listEntries, uploadList } from "@/lib/server/list-service";

/** GET /api/lists/suppression (all roles). */
export const GET = handle(async () => json(await listEntries(await requireUser(), "suppression")));

/** POST /api/lists/suppression (admin). Matching companies become SUPPRESSED; queued runs and drafts are handled by M3/M5 hooks (FR-SUP-3). */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, UploadListInput);
  return json(await uploadList(ctx, "suppression", input), 201);
});
