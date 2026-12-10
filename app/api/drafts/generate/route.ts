import { GenerateDraftInput } from "@/lib/contracts";
import { DRAFT_WRITER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { requestDraft } from "@/lib/server/draft-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/drafts/generate (Researcher or Admin; a person who holds only Reviewer gets 403): writes ONE draft for a researched company. Refused with 409 and a plain reason (nothing written, no AI call)
 * unless the company is RESEARCHED, has no hold, is not suppressed or blocked, has a selected offer and has at least 2 citable facts.
 * 201 with the draft (ready, or NEEDS_RESOLUTION after two failed checks), or 202 "waiting_for_ai" when the AI step runs through the development queue (CR-004).
 */
export const maxDuration = 120;

export const POST = handle(async (req: Request) => {
  const ctx = await requireRole(...DRAFT_WRITER_ROLES);
  const input = await parseBody(req, GenerateDraftInput);
  const outcome = await requestDraft(ctx, input);
  return json(outcome, "task_id" in outcome ? 202 : 201);
});
