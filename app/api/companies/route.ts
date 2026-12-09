import { CompanyListQuery, ManualCompanyInput } from "@/lib/contracts";
import { listCompaniesForPage } from "@/lib/server/cr012-fields";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody, parseQuery } from "@/lib/server/http";
import { createManualCompany } from "@/lib/server/import-service";

/** GET /api/companies?status=&q=&page= (all roles). The held list (`status=ON_HOLD`) also says who placed each open hold and when (CR-012 decision 15). */
export const GET = handle(async (req: Request) => {
  const ctx = await requireUser();
  return json(await listCompaniesForPage(ctx, parseQuery(req, CompanyListQuery)));
});

/**
 * POST /api/companies (admin, researcher): manual entry with the same rules as one CSV row (FR-IMP-2).
 * 201 when a company record exists afterwards (accepted, held, suppressed or blocked client);
 * 200 with the reason when no record is created (duplicate or invalid row).
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin", "researcher");
  const input = await parseBody(req, ManualCompanyInput);
  const { result, created } = await createManualCompany(ctx, input);
  return json(result, created ? 201 : 200);
});
