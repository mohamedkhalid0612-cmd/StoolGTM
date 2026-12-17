import { ContactInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { addContact, listCompanyContacts } from "@/lib/server/linkedin-contacts-service";

/** GET /api/companies/[id]/contacts (Reviewer or Admin; a Researcher gets 403: a contact's name is personal data): the company's saved contacts, oldest first. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  return json(await listCompanyContacts(session, id));
});

/** POST /api/companies/[id]/contacts (Reviewer or Admin): saves a name and a LinkedIn profile link the person typed in. 201 with the contact; 409 for a link saved twice or more than 10 contacts. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  const input = await parseBody(req, ContactInput);
  return json(await addContact(session, id, input), 201);
});
