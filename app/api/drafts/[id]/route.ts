import { EditDraftInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole, requireUser } from "@/lib/server/auth";
import { editDraft, getDraft } from "@/lib/server/draft-service";
import { handle, json, parseBody } from "@/lib/server/http";

type Params = { params: Promise<{ id: string }> };

/** GET /api/drafts/[id] (all roles): the approval view, with each sentence beside the evidence it cites, the warnings and what the viewer may do. */
export const GET = handle(async (_req: Request, ctx: Params) => {
  const session = await requireUser();
  const { id } = await ctx.params;
  return json(await getDraft(session, id));
});

/**
 * PUT /api/drafts/[id] (Reviewer or Admin): an edit makes a NEW version, checked with the six rules BEFORE it is saved. A failing edit is refused with plain reasons
 * (VALIDATION_FAILED) and saves nothing. The client sends only the subject and the sentences; the server sets the version and the footer.
 */
export const PUT = handle(async (req: Request, ctx: Params) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, EditDraftInput);
  return json(await editDraft(session, id, input));
});
