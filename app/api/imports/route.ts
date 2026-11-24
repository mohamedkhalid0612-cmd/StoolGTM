import { CreateImportInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { importCsv, listImports } from "@/lib/server/import-service";

/** GET /api/imports (all roles). */
export const GET = handle(async () => json(await listImports(await requireUser())));

/** POST /api/imports (admin, researcher). `attested` must be literally true, else 400 (AC04). */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin", "researcher");
  const input = await parseBody(req, CreateImportInput);
  return json(await importCsv(ctx, input), 201);
});
