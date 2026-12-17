import { ReplyQuery } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseQuery } from "@/lib/server/http";
import { listRepliesForPerson } from "@/lib/server/replies-service";

/**
 * GET /api/replies?filter=needs_you|all&limit=&cursor= (Reviewer and Admin; a Researcher gets 403): the stored replies of the organization, newest first, paged, with the full total.
 * A reply's text and the contact's name are personal data and are shown here only; the text is null once the retention time has passed.
 */
export const GET = handle(async (req: Request) => {
  const ctx = await requireRole(...DRAFT_REVIEWER_ROLES);
  const query = parseQuery(req, ReplyQuery);
  return json(await listRepliesForPerson(ctx, query));
});
