/**
 * Milestone 2 contracts: imports, companies, suppression and client lists, holds (PRD v2.2 FR-IMP, FR-DUP, FR-SUP, FR-REC).
 * Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 *
 * M2 API surface (WS-BE implements, WS-FE consumes; JSON; organization always from the session, never from input):
 *   POST   /api/imports                      CreateImportInput  -> ImportSummary (201)   admin, researcher. attested must be true, else 400 (AC04)
 *   GET    /api/imports                      -                  -> ImportList            all roles
 *   GET    /api/imports/[id]                 -                  -> ImportDetail          all roles (another organization's id is 404)
 *   POST   /api/companies                    CsvRow-like input  -> ManualCompanyResult   admin, researcher (same rules as one CSV row, FR-IMP-2)
 *   GET    /api/companies?status=&q=&page=   -                  -> CompanyList           all roles
 *   GET    /api/companies/[id]               -                  -> CompanyDetail         all roles (404 for another organization)
 *   POST   /api/companies/[id]/hold          HoldInput          -> CompanyDetail         admin, reviewer (manual hold, FR-SUP-4)
 *   DELETE /api/companies/[id]/hold          -                  -> CompanyDetail         admin, reviewer (release the manual hold)
 *   GET    /api/lists/suppression            -                  -> ListEntries           all roles
 *   POST   /api/lists/suppression            UploadListInput    -> ListUploadResult      admin (new suppression cancels queued runs, voids drafts: FR-SUP-3)
 *   DELETE /api/lists/suppression/[id]       -                  -> 204                   admin
 *   GET    /api/lists/clients                -                  -> ListEntries           all roles
 *   POST   /api/lists/clients                UploadListInput    -> ListUploadResult      admin
 *   DELETE /api/lists/clients/[id]           -                  -> 204                   admin
 * Errors always use ApiError (lib/contracts/org.ts). Another organization's resources are 404, never 403 (NFR-SEC-2).
 * Imported text (names, notes) is stored and shown as DATA, never used as instructions (FR-IMP-7).
 */
import { z } from "zod";
import { ActorKind, CompanyStatus, EmailStatus, HoldReason, ImportRowResult, ProvenanceLabel } from "./status";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "./import";

/** Extra facts about a row that do not change its result (shown next to the row). */
export const RowFlag = z.enum(["POSSIBLE_DUPLICATE", "DOMAIN_MISMATCH", "EMAIL_INVALID_SYNTAX", "EMAIL_FREEMAIL", "SOLE_TRADER_NOTE"]);
export type RowFlag = z.infer<typeof RowFlag>;

export const ImportRow = z.object({
  row_number: z.number().int().min(1),
  result: ImportRowResult,
  /** Plain-English reason, for example "domain missing" or "duplicate of harborsupply.example". */
  reason: z.string().max(300).optional(),
  company_id: z.string().optional(),
  flags: z.array(RowFlag).default([]),
});
export type ImportRow = z.infer<typeof ImportRow>;

export const ImportCounts = z.object({
  total: z.number().int().min(0),
  accepted: z.number().int().min(0),
  rejected_invalid: z.number().int().min(0),
  duplicate: z.number().int().min(0),
  suppressed: z.number().int().min(0),
  blocked_existing_client: z.number().int().min(0),
  on_hold: z.number().int().min(0),
});
export type ImportCounts = z.infer<typeof ImportCounts>;

/**
 * POST /api/imports body. The CSV travels as text inside JSON (UTF-8, header row required), so no multipart is needed.
 * `attested` must be literally true (FR-IMP-4, AC04): the user confirms the list was collected lawfully and may be used.
 */
export const CreateImportInput = z.object({
  file_name: z.string().trim().min(1, "file_name is required").max(255),
  csv: z
    .string()
    .min(1, "The file is empty")
    .refine((s) => new TextEncoder().encode(s).length <= IMPORT_MAX_BYTES, `The file is larger than ${IMPORT_MAX_BYTES / (1024 * 1024)} MB`),
  attested: z.literal(true, { message: "You must confirm the list may be used before importing" }),
});
export type CreateImportInput = z.infer<typeof CreateImportInput>;

export const ImportSummary = z.object({
  id: z.string().min(1),
  file_name: z.string().nullable(),
  status: z.enum(["processing", "completed", "failed"]),
  counts: ImportCounts,
  attested_at: z.iso.datetime({ offset: true }),
  created_at: z.iso.datetime({ offset: true }),
});
export type ImportSummary = z.infer<typeof ImportSummary>;

export const ImportDetail = ImportSummary.extend({ rows: z.array(ImportRow) });
export type ImportDetail = z.infer<typeof ImportDetail>;

export const ImportList = z.object({ imports: z.array(ImportSummary) });
export type ImportList = z.infer<typeof ImportList>;

export { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS };

/** Manual entry (FR-IMP-2): the same fields and rules as one CSV row; attestation also required. */
export const ManualCompanyInput = z.object({
  company_name: z.string().trim().min(1, "company_name missing").max(300),
  domain: z.string().trim().min(1, "domain missing").max(300),
  country: z.string().trim().length(2, "country must be a 2-letter code"),
  source_of_record: z.string().trim().min(1, "source_of_record missing").max(300),
  collected_on: z.iso.date({ message: "collected_on must be YYYY-MM-DD" }),
  employees: z.number().int().min(0).optional(),
  contact_role: z.string().trim().max(200).optional(),
  contact_email: z.string().trim().max(320).optional(),
  notes: z.string().max(2000).optional(),
  attested: z.literal(true, { message: "You must confirm the data may be used before saving" }),
});
export type ManualCompanyInput = z.infer<typeof ManualCompanyInput>;

export const ManualCompanyResult = ImportRow.omit({ row_number: true });
export type ManualCompanyResult = z.infer<typeof ManualCompanyResult>;

export const Contact = z.object({
  id: z.string().min(1),
  role: z.string().nullable(),
  email: z.string().nullable(),
  email_status: EmailStatus,
  /** Always USER_SUPPLIED in M2: contacts come only from the user's own list (NFR-PRIV-1). */
  provenance: ProvenanceLabel.default("USER_SUPPLIED"),
});
export type Contact = z.infer<typeof Contact>;

export const CompanySummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  domain: z.string(),
  country: z.string().length(2),
  employees: z.number().int().nullable(),
  status: CompanyStatus,
  hold_reason: HoldReason.nullable(),
  possible_duplicate_of: z.string().nullable(),
  created_at: z.iso.datetime({ offset: true }),
  /**
   * CR-012 decision 15 (Holds and Lists choice 2 A): who placed the open hold and when, on ON_HOLD rows of the held list
   * (`GET /api/companies?status=ON_HOLD`); absent elsewhere. `automatic` for a hold an import placed (reason other than MANUAL),
   * otherwise `you` or `teammate` from `holds.placed_by`.
   */
  open_hold: z.object({ placed_by: ActorKind, placed_at: z.iso.datetime({ offset: true }) }).optional(),
});
export type CompanySummary = z.infer<typeof CompanySummary>;

export const CompanyDetail = CompanySummary.extend({
  source_of_record: z.string(),
  collected_on: z.string(),
  /** Imported notes are DATA (FR-IMP-7); the UI shows them as plain text, never as instructions. */
  notes: z.string().nullable(),
  contacts: z.array(Contact),
});
export type CompanyDetail = z.infer<typeof CompanyDetail>;

export const CompanyListQuery = z.object({
  status: CompanyStatus.optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50),
});
export type CompanyListQuery = z.infer<typeof CompanyListQuery>;

export const CompanyList = z.object({
  companies: z.array(CompanySummary),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
});
export type CompanyList = z.infer<typeof CompanyList>;

export const HoldInput = z.object({ note: z.string().trim().max(500).optional() });
export type HoldInput = z.infer<typeof HoldInput>;

/** Suppression and client lists (FR-SUP-1): domains (subdomains match) and, for suppression, emails. */
export const ListEntryType = z.enum(["domain", "email"]);
export type ListEntryType = z.infer<typeof ListEntryType>;

export const ListEntry = z.object({
  id: z.string().min(1),
  type: ListEntryType,
  value: z.string().min(1),
  reason: z.string().nullable(),
  added_at: z.iso.datetime({ offset: true }),
});
export type ListEntry = z.infer<typeof ListEntry>;

export const ListEntries = z.object({ entries: z.array(ListEntry) });
export type ListEntries = z.infer<typeof ListEntries>;

/** One value per line or an array. Values are lower-cased and normalized by the server (domains: same rule as FR-DUP-1). */
export const UploadListInput = z.object({
  values: z.array(z.string().trim().min(1).max(320)).min(1, "Add at least one value").max(5000),
  reason: z.string().trim().max(300).optional(),
  type: ListEntryType.default("domain"),
});
export type UploadListInput = z.infer<typeof UploadListInput>;

export const ListUploadResult = z.object({
  added: z.number().int().min(0),
  skipped_invalid: z.number().int().min(0),
  skipped_existing: z.number().int().min(0),
  /** Suppression only: companies moved to SUPPRESSED, runs cancelled, drafts voided (FR-SUP-3). */
  companies_suppressed: z.number().int().min(0).default(0),
});
export type ListUploadResult = z.infer<typeof ListUploadResult>;

/** Audit actions written by M2 routes (insert-only audit_events; FR-LOG-1). */
export const M2_AUDIT_ACTIONS = [
  "IMPORT_ATTESTED",
  "IMPORT_COMPLETED",
  "COMPANY_CREATED",
  "SUPPRESSION_ADDED",
  "SUPPRESSION_REMOVED",
  "CLIENT_LIST_UPDATED",
  "HOLD_PLACED",
  "HOLD_RELEASED",
] as const;
