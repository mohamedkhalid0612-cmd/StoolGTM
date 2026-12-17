import { EraseContactInput } from "@/lib/contracts/governance";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { eraseContact } from "@/lib/server/privacy-service";

/**
 * POST /api/privacy/erase-contact (Admin only): removes one saved contact (by id) with its LinkedIn tasks and replies, or, for an objection, also suppresses the company. The organization comes from the
 * session; a contact of another organization is 404. The answer holds counts only, and the audit row `CONTACT_ERASED` holds ids and counts only (Milestone 6, NFR-PRIV-4).
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, EraseContactInput);
  return json(await eraseContact(ctx, input));
});
