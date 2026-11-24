import { HoldInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { placeManualHold, releaseHold } from "@/lib/server/company-service";
import { ApiError } from "@/lib/server/errors";
import { handle, json } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/companies/[id]/hold (admin, reviewer): manual hold (FR-SUP-4). The body is optional. */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "reviewer");
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim() !== "") {
    try {
      raw = JSON.parse(text);
    } catch {
      raw = null;
    }
  }
  const parsed = HoldInput.safeParse(raw);
  if (!parsed.success) throw new ApiError("VALIDATION_FAILED", "The note is too long or the request is not valid JSON.", { note: "Use at most 500 characters" });
  const { id } = await params;
  return json(await placeManualHold(ctx, id, parsed.data));
});

/** DELETE /api/companies/[id]/hold (admin, reviewer): release the hold. */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "reviewer");
  const { id } = await params;
  return json(await releaseHold(ctx, id));
});
