import { requireUser } from "@/lib/server/auth";
import { getDraftQueue } from "@/lib/server/draft-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/drafts/queue (all roles): the drafts waiting for a decision, oldest first. Only a Reviewer or Admin can act on them. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getDraftQueue(ctx));
});
