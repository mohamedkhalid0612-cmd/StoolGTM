import { FollowUpDraftInput } from "@/lib/contracts";
import { DRAFT_WRITER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { requestFollowUp } from "@/lib/server/followup-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/drafts/follow-up (Researcher or Admin; a person who holds only Reviewer gets 403): writes ONE follow-up note for a first message that was sent and got no reply
 * (CR-015 phase D). Refused with 409 and a plain reason (nothing written, no AI call) when the first message has a reply, a meeting or a bounce, when the company is on hold,
 * suppressed, an existing client or a duplicate, when a follow-up is being written, waiting for a decision, replaced or approved or was already copied or exported, when no
 * offer is selected, or when no fact of the first message can still be cited. An unknown message, another organization's message and a follow-up message are 404.
 * 201 with the draft (ready, or NEEDS_RESOLUTION after two failed checks), or 202 "waiting_for_ai" when the AI step runs through the development queue
 * (poll GET /api/drafts/generate/[taskId], the same route as a first draft). Nothing is sent: a person reviews, approves, copies and marks it as sent.
 */
export const maxDuration = 120;

export const POST = handle(async (req: Request) => {
  const ctx = await requireRole(...DRAFT_WRITER_ROLES);
  const input = await parseBody(req, FollowUpDraftInput);
  const outcome = await requestFollowUp(ctx, input);
  return json(outcome, "task_id" in outcome ? 202 : 201);
});
