/**
 * CSV import and manual entry (FR-IMP-1 to FR-IMP-7, FR-DUP, FR-SUP, FR-REC). Route handlers stay thin: guard ->
 * validate -> one call here. The organization id always comes from the session context, never from input.
 *
 * Rows are decided one at a time, in file order, against the organization's lists and companies (so a later row
 * sees the companies an earlier row created). The decisions are then written in batches, which keeps a
 * 1,000-row import well under the 30 second target (NFR-PERF-1). A unique-index conflict (a concurrent import won)
 * turns that row into a duplicate instead of failing the import.
 * Imported text is DATA: it is stored and shown, never executed or used as an instruction (FR-IMP-7).
 */
import type { CreateImportInput, ImportCounts, ImportDetail, ImportList, ImportRow, ImportSummary, ManualCompanyInput, ManualCompanyResult } from "@/lib/contracts";
import { GateContext, evaluateGates } from "@/lib/domain/gates";
import { CsvFileError, parseCsv, validateRow, type RawRow } from "@/lib/domain/import-rows";
import { uid, type ActingContext } from "./actor";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import type { NewCompany, Store } from "./store";
import { askerOf, requireImportSize, requireRoom } from "./usage-service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Planned {
  row: ImportRow;
  company?: NewCompany;
}

export function emptyCounts(): ImportCounts {
  return { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 };
}

export function countRows(rows: readonly { result: ImportRow["result"] }[]): ImportCounts {
  const c = emptyCounts();
  c.total = rows.length;
  for (const r of rows) {
    if (r.result === "ACCEPTED") c.accepted++;
    else if (r.result === "REJECTED_INVALID") c.rejected_invalid++;
    else if (r.result === "DUPLICATE") c.duplicate++;
    else if (r.result === "SUPPRESSED") c.suppressed++;
    else if (r.result === "BLOCKED_EXISTING_CLIENT") c.blocked_existing_client++;
    else if (r.result === "ON_HOLD") c.on_hold++;
  }
  return c;
}

/** Decides every row (validation, then gates) against a snapshot, then writes the companies. Returns the rows in order. */
export async function decideAndStore(store: Store, ctx: ActingContext, inputs: { raw: RawRow; problem?: string }[]): Promise<ImportRow[]> {
  const orgId = ctx.org.id;
  const snap = await store.loadGateSnapshot(orgId);
  const gates = new GateContext({
    suppressedDomains: snap.suppression.filter((e) => e.type === "domain").map((e) => e.value),
    suppressedEmails: snap.suppression.filter((e) => e.type === "email").map((e) => e.value),
    clientDomains: snap.clients,
    freemail: snap.freemail,
    companies: snap.companies,
  });

  const planned: Planned[] = [];
  inputs.forEach(({ raw, problem }, i) => {
    const row_number = i + 1;
    const v = problem ? ({ ok: false, reason: problem } as const) : validateRow(raw);
    if (!v.ok) {
      planned.push({ row: { row_number, result: "REJECTED_INVALID", reason: v.reason, flags: [] } });
      return;
    }
    const d = evaluateGates({ name: v.row.name, domain: v.row.domain, country: v.row.country, companyNumber: v.row.companyNumber, notes: v.row.notes, contactEmail: v.row.contactEmail }, gates);
    if (d.status === null) {
      planned.push({ row: { row_number, result: "DUPLICATE", reason: d.reason, company_id: d.duplicateOfId, flags: d.flags } });
      return;
    }
    // A contact exists only when the user supplied a usable one: a role, or an email with valid syntax (AC20).
    const emailOk = d.emailStatus !== null;
    const hasContact = emailOk || (v.row.contactRole !== null && v.row.contactEmail === null);
    const company: NewCompany = {
      id: crypto.randomUUID(),
      name: v.row.name,
      domain: v.row.domain,
      companyNumber: v.row.companyNumber,
      country: v.row.country,
      employees: v.row.employees,
      sourceOfRecord: v.row.sourceOfRecord,
      collectedOn: v.row.collectedOn,
      status: d.status,
      holdReason: d.holdReason,
      possibleDuplicateOf: d.possibleDuplicateOfId ?? null,
      notes: v.row.notes,
      contact: hasContact ? { role: v.row.contactRole, email: emailOk ? v.row.contactEmail : null, emailStatus: d.emailStatus ?? "UNCHECKED" } : null,
      placedBy: uid(ctx),
    };
    gates.addCompany({ id: company.id, name: company.name, domain: company.domain, companyNumber: company.companyNumber });
    planned.push({ row: { row_number, result: d.result, ...(d.reason ? { reason: d.reason } : {}), company_id: company.id, flags: d.flags }, company });
  });

  const toCreate = planned.filter((p) => p.company);
  // M6 (FR-CAP-1): the active-company cap. Only rows that become companies count; a batch that would pass the limit is refused whole, before anything is written.
  if (toCreate.length > 0) await requireRoom(store, askerOf(ctx), "active_companies", { adding: toCreate.length });
  const results = toCreate.length > 0 ? await store.insertCompanies(orgId, toCreate.map((p) => p.company!)) : [];
  const remap = new Map<string, string | null>(); // company id that was refused -> the original that owns the key
  for (let i = 0; i < toCreate.length; i++) {
    const r = results[i];
    if (r.ok) continue;
    const c = toCreate[i].company!;
    const original = await store.findCompanyIdByKey(orgId, r.taken === "domain" ? { domain: c.domain } : { companyNumber: c.companyNumber ?? undefined });
    remap.set(c.id, original);
    toCreate[i].row = { row_number: toCreate[i].row.row_number, result: "DUPLICATE", reason: r.taken === "domain" ? `duplicate of ${c.domain}` : `duplicate: company number ${c.companyNumber} already exists`, ...(original ? { company_id: original } : {}), flags: toCreate[i].row.flags.filter((f) => f !== "POSSIBLE_DUPLICATE") };
  }
  return planned.map((p) => {
    const link = p.row.company_id;
    if (p.row.result === "DUPLICATE" && link && remap.has(link)) {
      const to = remap.get(link);
      const { company_id: _drop, ...rest } = p.row;
      void _drop;
      return to ? { ...rest, company_id: to } : rest;
    }
    return p.row;
  });
}

/** POST /api/imports: the attestation was already checked by the contract schema (literal true, AC04). */
export async function importCsv(ctx: SessionContext, input: CreateImportInput): Promise<ImportSummary> {
  const { store } = await getDeps();
  let parsed;
  try {
    parsed = parseCsv(input.csv, Number.MAX_SAFE_INTEGER); // the row limit is the organization's own number, checked next with the cap helper
  } catch (e) {
    if (e instanceof CsvFileError) throw new ApiError("VALIDATION_FAILED", e.message, e.fields ?? { csv: e.message });
    throw e;
  }

  await requireImportSize(store, askerOf(ctx), parsed.rows.length); // M6 (FR-CAP-1): too many rows is the plain CAP_REACHED answer, before anything is saved

  const attestedAt = new Date().toISOString();
  const job = await store.createImportJob(ctx.org.id, { fileName: input.file_name, attestedBy: ctx.user.id, attestedAt });
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "IMPORT_ATTESTED", targetType: "import_job", targetId: job.id, details: { file_name: input.file_name, rows: parsed.rows.length } });

  let rows: ImportRow[];
  try {
    rows = await decideAndStore(store, ctx, parsed.rows.map((raw, i) => ({ raw, problem: parsed.rowProblems.get(i) })));
    await store.insertImportRows(ctx.org.id, job.id, rows);
  } catch (e) {
    await store.finishImportJob(ctx.org.id, job.id, "failed", emptyCounts()).catch(() => undefined);
    throw e;
  }
  const counts = countRows(rows);
  await store.finishImportJob(ctx.org.id, job.id, "completed", counts);
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "IMPORT_COMPLETED", targetType: "import_job", targetId: job.id, details: { ...counts } });
  return { id: job.id, file_name: input.file_name, status: "completed", counts, attested_at: attestedAt, created_at: job.created_at };
}

/** POST /api/companies: the same rules as one CSV row (FR-IMP-2). `created` is true when a company record exists afterwards. */
export async function createManualCompany(ctx: SessionContext, input: ManualCompanyInput): Promise<{ result: ManualCompanyResult; created: boolean }> {
  const { store } = await getDeps();
  const raw: RawRow = {
    company_name: input.company_name,
    domain: input.domain,
    country: input.country,
    source_of_record: input.source_of_record,
    collected_on: input.collected_on,
    employees: input.employees === undefined ? undefined : String(input.employees),
    contact_role: input.contact_role,
    contact_email: input.contact_email,
    notes: input.notes,
  };
  const [row] = await decideAndStore(store, ctx, [{ raw }]);
  const { row_number: _n, ...result } = row;
  void _n;
  const created = row.result !== "REJECTED_INVALID" && row.result !== "DUPLICATE";
  if (created) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "COMPANY_CREATED", targetType: "company", targetId: row.company_id, details: { via: "manual", result: row.result, attested: true } });
  }
  return { result: result as ManualCompanyResult, created };
}

export async function listImports(ctx: SessionContext): Promise<ImportList> {
  const { store } = await getDeps();
  return { imports: await store.listImports(ctx.org.id) };
}

/** Another organization's import is 404 (NFR-SEC-2) and the attempt is audited. */
export async function getImportDetail(ctx: SessionContext, id: string): Promise<ImportDetail> {
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const summary = await store.getImport(ctx.org.id, id);
  if (!summary) {
    if (await store.existsInOtherOrg("import", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "import_job", targetId: id });
    }
    throw notFound();
  }
  return { ...summary, rows: await store.listImportRows(ctx.org.id, id) };
}
