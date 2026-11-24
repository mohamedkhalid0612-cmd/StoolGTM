/**
 * Live helpers for the M2 (data intake) acceptance suites (WS-QA). Written against lib/contracts/company.ts only.
 * Everything here goes through the app routes as a signed-in test user, except fixtures that have no route
 * (the global free-mail list, seeded findings) which use the guarded harness.
 */
import { expect } from "vitest";
import {
  CompanyDetail,
  CompanyList,
  ImportDetail,
  ImportSummary,
  ListEntries,
  ListUploadResult,
  ManualCompanyResult,
  type ImportRow,
} from "../../lib/contracts/company";
import type { Role } from "../../lib/contracts/status";
import { FIRST_PARTY_LISTS, SYNTHETIC_RECORD_IDS } from "../fixtures";
import { expectOk } from "./assertions";
import type { Harness, HttpResult, TestClient, TestOrg } from "./supabase";

/** Reason shown on every case that cannot run before M3 (research) or M5 (drafts, export). Never reported as passed. */
export const BLOCKED_M3_M5 = "BLOCKED: needs M3 or M5";

/** A random UUID that exists nowhere, used as the "non-existent id" baseline for cross-organization 404 checks. */
export const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";

export interface Workspace {
  org: TestOrg;
  admin: TestClient;
}

/** A tracked test organization plus an admin user (signed in). */
export async function makeWorkspace(h: Harness, prefix: string, roles: Role[] = ["admin"]): Promise<Workspace> {
  const org = await h.createTestOrg(prefix);
  const admin = h.clientFor(await h.createTestUser(org.id, roles));
  return { org, admin };
}

/** Add a signed-in user with the given roles to an existing test organization. */
export async function addUser(h: Harness, org: TestOrg, roles: Role[]): Promise<TestClient> {
  return h.clientFor(await h.createTestUser(org.id, roles));
}

/**
 * Make sure the synthetic free-mail domain (PRD 13.12: freemail.example) is in the global free-mail list.
 * The table has no organization, so the harness never deletes from it; a reserved `.example` row is harmless.
 */
export async function ensureFreemailDomain(h: Harness): Promise<void> {
  for (const domain of FIRST_PARTY_LISTS.freemailDomains) {
    const r = await h.service("POST", "/freemail_domains?on_conflict=domain", { domain }, "resolution=ignore-duplicates,return=minimal");
    if (r.status >= 300) throw new Error(`ensureFreemailDomain failed: HTTP ${r.status} ${r.text.slice(0, 160)}`);
  }
}

/** POST /api/imports. `attested` defaults to true; pass `null` to omit the field entirely. */
export function importCsv(
  c: TestClient,
  csv: string,
  opts: { fileName?: string; attested?: boolean | string | null } = {},
): Promise<HttpResult> {
  const body: Record<string, unknown> = { file_name: opts.fileName ?? "qa-import.csv", csv };
  const attested = opts.attested === undefined ? true : opts.attested;
  if (attested !== null) body.attested = attested;
  return c.app("POST", "/api/imports", body);
}

export function parseSummary(res: HttpResult): ImportSummary {
  expectOk(res);
  expect(res.status, "POST /api/imports answers 201").toBe(201);
  return ImportSummary.parse(res.json);
}

/** Import and return the summary plus the per-row detail (GET /api/imports/[id]). */
export async function importAndLoad(c: TestClient, csv: string, opts: Parameters<typeof importCsv>[2] = {}): Promise<{ summary: ImportSummary; detail: ImportDetail }> {
  const summary = parseSummary(await importCsv(c, csv, opts));
  const detail = await getImportDetail(c, summary.id);
  return { summary, detail };
}

export async function getImportDetail(c: TestClient, id: string): Promise<ImportDetail> {
  const res = await c.app("GET", `/api/imports/${id}`);
  expectOk(res);
  return ImportDetail.parse(res.json);
}

/** Row of an import by 1-based data row number (header excluded). */
export function rowAt(detail: ImportDetail, dataRowNumber: number): ImportRow {
  const row = detail.rows.find((r) => r.row_number === dataRowNumber);
  if (!row) throw new Error(`import ${detail.id} has no row ${dataRowNumber} (rows: ${detail.rows.map((r) => r.row_number).join(",")})`);
  return row;
}

/** Row of the S01..S17 file by record id ("S05"). */
export function rowOfRecord(detail: ImportDetail, recordId: (typeof SYNTHETIC_RECORD_IDS)[number]): ImportRow {
  return rowAt(detail, SYNTHETIC_RECORD_IDS.indexOf(recordId) + 1);
}

/** Group the row_numbers of an import by result. */
export function resultsByRow(detail: ImportDetail): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const r of detail.rows) (out[r.result] ??= []).push(r.row_number);
  return out;
}

export async function getCompany(c: TestClient, id: string): Promise<CompanyDetail> {
  const res = await c.app("GET", `/api/companies/${id}`);
  expectOk(res);
  return CompanyDetail.parse(res.json);
}

export async function listCompanies(c: TestClient, query = ""): Promise<CompanyList> {
  const res = await c.app("GET", `/api/companies${query ? `?${query}` : ""}`);
  expectOk(res);
  return CompanyList.parse(res.json);
}

/** Every company of the workspace, paging through the list (page size 100 is the contract maximum). */
export async function allCompanies(c: TestClient): Promise<CompanyList["companies"]> {
  const out: CompanyList["companies"] = [];
  for (let page = 1; page < 50; page++) {
    const l = await listCompanies(c, `page=${page}&page_size=100`);
    out.push(...l.companies);
    if (out.length >= l.total || l.companies.length === 0) break;
  }
  return out;
}

export async function uploadList(c: TestClient, kind: "suppression" | "clients", values: string[], extra: { type?: "domain" | "email"; reason?: string } = {}): Promise<ListUploadResult> {
  const res = await c.app("POST", `/api/lists/${kind}`, { values, ...extra });
  expectOk(res);
  return ListUploadResult.parse(res.json);
}

export async function readList(c: TestClient, kind: "suppression" | "clients"): Promise<ListEntries["entries"]> {
  const res = await c.app("GET", `/api/lists/${kind}`);
  expectOk(res);
  return ListEntries.parse(res.json).entries;
}

/** PRD 13.12 first-party lists: suppression marigold.example, existing client crescent.example. */
export async function loadFirstPartyLists(admin: TestClient): Promise<void> {
  await uploadList(admin, "suppression", [...FIRST_PARTY_LISTS.suppression], { reason: "opted out 2026-09-01" });
  await uploadList(admin, "clients", [...FIRST_PARTY_LISTS.existingClients]);
}

/** Add one company through POST /api/companies (the "already in the workspace" record, FR-IMP-2). Returns the parsed result. */
export async function addManualCompany(
  c: TestClient,
  input: { company_name: string; domain: string; country?: string; source_of_record?: string; collected_on?: string; [k: string]: unknown },
): Promise<{ status: number; result: ManualCompanyResult }> {
  const res = await c.app("POST", "/api/companies", {
    country: "US",
    source_of_record: "Own CRM export",
    collected_on: "2026-09-01",
    attested: true,
    ...input,
  });
  expect([200, 201, 409, 422], `manual company answers a result (HTTP ${res.status}: ${res.text.slice(0, 160)})`).toContain(res.status);
  return { status: res.status, result: ManualCompanyResult.parse(res.json) };
}

/** PRD 13.12: Harbor Supply Co (harborsupply.example) is already in the workspace before S06 arrives (AC07). */
export async function addHarborSupply(c: TestClient): Promise<string> {
  const { result } = await addManualCompany(c, { company_name: "Harbor Supply Co", domain: "harborsupply.example", country: "US" });
  expect(result.result, "the pre-existing workspace company is accepted").toBe("ACCEPTED");
  expect(result.company_id).toBeTruthy();
  return result.company_id!;
}

/** Companies of a test organization read with the secret key (verifying what the database really holds). */
export const dbCompanies = (h: Harness, orgId: string, extra = "") =>
  h.readAdmin<{ id: string; name: string; domain_normalized: string; status: string; hold_reason: string | null; possible_duplicate_of: string | null; notes: string | null }>(
    "companies",
    `select=id,name,domain_normalized,status,hold_reason,possible_duplicate_of,notes&org_id=eq.${orgId}${extra}`,
  );

export const dbContacts = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; email: string | null; email_status: string; role: string | null }>("contacts", `select=id,email,email_status,role&org_id=eq.${orgId}&company_id=eq.${companyId}`);

/** True when the audit event's details mention the given count, whichever way the route shapes the JSON. */
export function detailsMention(details: unknown, key: string, value: number): boolean {
  return new RegExp(`"${key}"\\s*:\\s*${value}\\b`).test(JSON.stringify(details ?? {}));
}
