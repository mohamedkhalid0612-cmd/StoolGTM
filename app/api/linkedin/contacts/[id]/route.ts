import { ContactPatch } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { removeContact, updateContact } from "@/lib/server/linkedin-contacts-service";

/** PATCH /api/linkedin/contacts/[id] (Reviewer or Admin): a new name and/or link. A new link is another person: the connection state starts again. 409 while the companion works on the contact. */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  const input = await parseBody(req, ContactPatch);
  return json(await updateContact(session, id, input));
});

/** DELETE /api/linkedin/contacts/[id] (Reviewer or Admin): removes the contact and its tasks. 409 while the companion works on the contact. */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  return json(await removeContact(session, id));
});
