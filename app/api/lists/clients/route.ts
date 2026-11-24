import { UploadListInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { listEntries, uploadList } from "@/lib/server/list-service";

/** GET /api/lists/clients (all roles). */
export const GET = handle(async () => json(await listEntries(await requireUser(), "clients")));

/** POST /api/lists/clients (admin). Domains only; subdomains match at import time. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, UploadListInput);
  return json(await uploadList(ctx, "clients", input), 201);
});
