import { requireRole } from "@/lib/server/auth";
import { handle, noContent } from "@/lib/server/http";
import { removeListEntry } from "@/lib/server/list-service";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/lists/suppression/[id] (admin). Companies already suppressed stay SUPPRESSED until a person decides otherwise. */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin");
  const { id } = await params;
  await removeListEntry(ctx, "suppression", id);
  return noContent();
});
