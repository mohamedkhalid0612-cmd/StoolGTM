/**
 * Companies: list, detail, manual hold and release (FR-SUP-4). The organization id always comes from the session.
 * Another organization's company is 404 and the attempt is audited as CROSS_ORG_ACCESS_DENIED (NFR-SEC-2).
 */
import type { CompanyDetail, CompanyList, CompanyListQuery, HoldInput } from "@/lib/contracts";
import { FINAL_BLOCKING_STATUSES } from "@/lib/contracts";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { cancelQueuedRunsForCompanies } from "./m2-hooks";
import type { CompanyRow, ContactRow } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toSummary(c: CompanyRow) {
  return {
    id: c.id,
    name: c.name,
    domain: c.domain,
    country: c.country,
    employees: c.employees,
    status: c.status,
    hold_reason: c.hold_reason,
    possible_duplicate_of: c.possible_duplicate_of,
    created_at: c.created_at,
  };
}

function toDetail(c: CompanyRow, contacts: ContactRow[]): CompanyDetail {
  return {
    ...toSummary(c),
    source_of_record: c.source_of_record,
    collected_on: c.collected_on,
    notes: c.notes,
    // Always labelled as the user's own data; an email is never "verified" (FR-REC-2).
    contacts: contacts.map((k) => ({ id: k.id, role: k.role, email: k.email, email_status: k.email_status, provenance: "USER_SUPPLIED" as const })),
  };
}

export async function listCompanies(ctx: SessionContext, query: CompanyListQuery): Promise<CompanyList> {
  const { store } = await getDeps();
  const { rows, total } = await store.listCompanies(ctx.org.id, { status: query.status, q: query.q || undefined, page: query.page, pageSize: query.page_size });
  return { companies: rows.map(toSummary), total, page: query.page, page_size: query.page_size };
}

async function load(ctx: SessionContext, id: string) {
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const found = await store.getCompany(ctx.org.id, id);
  if (!found) {
    if (await store.existsInOtherOrg("company", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "company", targetId: id });
    }
    throw notFound();
  }
  return { store, ...found };
}

export async function getCompanyDetail(ctx: SessionContext, id: string): Promise<CompanyDetail> {
  const { company, contacts } = await load(ctx, id);
  return toDetail(company, contacts);
}

/** POST /api/companies/[id]/hold (admin, reviewer). Not allowed on blocked, already-held or running companies. */
export async function placeManualHold(ctx: SessionContext, id: string, input: HoldInput): Promise<CompanyDetail> {
  const { store, company } = await load(ctx, id);
  if (company.status === "ON_HOLD") throw new ApiError("CONFLICT", "This company is already on hold.");
  if (FINAL_BLOCKING_STATUSES.includes(company.status)) throw new ApiError("CONFLICT", "This company is blocked and cannot be put on hold.");
  if (company.status === "RESEARCHING") throw new ApiError("CONFLICT", "Research is running for this company. Try again when it finishes.");
  // A QUEUED company's run is cancelled below, so releasing the hold later must not restore QUEUED (there would be no run).
  const priorStatus = company.status === "QUEUED" ? "IMPORTED" : company.status;
  const ok = await store.placeHold(ctx.org.id, id, { reason: "MANUAL", note: input.note ?? null, placedBy: ctx.user.id, priorStatus });
  if (!ok) throw new ApiError("CONFLICT", "This company is already on hold.");
  await cancelQueuedRunsForCompanies(ctx.org.id, [id]); // FR-SUP-3: a new hold cancels a queued run
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "HOLD_PLACED", targetType: "company", targetId: id, details: { reason: "MANUAL", prior_status: company.status } });
  return getCompanyDetail(ctx, id);
}

/** DELETE /api/companies/[id]/hold (admin, reviewer). Releases any open hold, automatic or manual (FR-SUP-4). */
export async function releaseHold(ctx: SessionContext, id: string): Promise<CompanyDetail> {
  const { store, company } = await load(ctx, id);
  if (company.status !== "ON_HOLD") throw new ApiError("CONFLICT", "This company is not on hold.");
  const restored = await store.releaseHold(ctx.org.id, id, ctx.user.id);
  if (!restored) throw new ApiError("CONFLICT", "This company is not on hold.");
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "HOLD_RELEASED", targetType: "company", targetId: id, details: { released_reason: company.hold_reason, restored_status: restored } });
  return getCompanyDetail(ctx, id);
}
