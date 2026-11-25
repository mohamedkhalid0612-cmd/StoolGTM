/** msw handlers that follow the route table in lib/contracts/org.ts. Used by the dev mock mode and by tests. */
import { http, HttpResponse } from "msw";
import { CreateOrgInput, InviteInput, UpdateRolesInput } from "@/lib/contracts/org";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { IcpInput } from "@/lib/contracts/icp";
import {
  CompanyListQuery,
  CreateImportInput,
  HoldInput,
  ManualCompanyInput,
  UploadListInput,
  type CompanyDetail,
  type ImportDetail,
  type ListEntry,
} from "@/lib/contracts/company";
import { FINAL_BLOCKING_STATUSES, type Role } from "@/lib/contracts/status";
import { manualRow, normalizeDomain, processRow, runImport } from "./intake";
import { evidenceHandlers } from "./evidence";
import { researchHandlers } from "./research";
import { mockDb, saveMockDb, type MockDb } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

function fieldsFrom(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
}

export function createHandlers(db: MockDb = mockDb) {
  const guard = (adminOnly: boolean) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (adminOnly && !db.roles.includes("admin")) return fail(403, "FORBIDDEN", "Only admins can do this.");
    return null;
  };
  const me = () => ({ user: db.user, org: { id: "org_1", name: db.orgName }, roles: db.roles });

  return [
    http.get("*/api/me", () => guard(false) ?? HttpResponse.json(me())),
    http.post("*/api/org", async ({ request }) => {
      if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
      const parsed = CreateOrgInput.safeParse(await request.json());
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsFrom(parsed.error.issues));
      db.hasOrg = true;
      db.orgName = parsed.data.name;
      db.roles = ["admin"];
      saveMockDb();
      return HttpResponse.json(me(), { status: 201 });
    }),
    http.get("*/api/members", () => guard(true) ?? HttpResponse.json({ members: db.members })),
    http.post("*/api/members/invite", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = InviteInput.safeParse(await request.json());
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsFrom(parsed.error.issues));
      if (db.members.some((m) => m.email === parsed.data.email)) return fail(409, "CONFLICT", "That person is already a member or has been invited.");
      const member = { user_id: `u_${db.members.length + 1}`, email: parsed.data.email, roles: parsed.data.roles, status: "invited" as const };
      db.members.push(member);
      return HttpResponse.json(member, { status: 201 });
    }),
    http.patch("*/api/members/:userId", async ({ request, params }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = UpdateRolesInput.safeParse(await request.json());
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose at least one role.", { roles: parsed.error.issues[0]?.message ?? "Invalid roles" });
      const member = db.members.find((m) => m.user_id === params.userId);
      if (!member) return fail(404, "NOT_FOUND", "We could not find that.");
      member.roles = parsed.data.roles;
      return HttpResponse.json(member);
    }),
    http.delete("*/api/members/:userId", ({ params }) => {
      const denied = guard(true);
      if (denied) return denied;
      const i = db.members.findIndex((m) => m.user_id === params.userId);
      if (i < 0) return fail(404, "NOT_FOUND", "We could not find that.");
      db.members.splice(i, 1);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("*/api/icp", () => {
      const denied = guard(false);
      if (denied) return denied;
      const versions = [...db.icpVersions].sort((a, b) => b.version - a.version);
      return HttpResponse.json({ current: versions[0] ?? null, versions });
    }),
    http.post("*/api/icp/generate", () => {
      const denied = guard(true);
      if (denied) return denied;
      const n = db.icpVersions.length + 1;
      const icp = {
        id: `icp_${n}`,
        version: n,
        criteria: { industries: ["Logistics", "Retail", "Freight firms"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion" as const], exclusions: ["Gambling", "Tobacco"], freshness_months: 12 },
        source: "website" as const,
        evidence: [
          { field: "industries" as const, basis: "stated" as const, value: "Logistics", mentions: 5, pages: 3, candidates: 4, snippet: "We help growing logistics and retail companies win more customers online.", source_url: "https://brightpath.example/" },
          { field: "industries" as const, basis: "stated" as const, value: "Retail", mentions: 3, pages: 2, candidates: 4, snippet: "We help growing logistics and retail companies win more customers online.", source_url: "https://brightpath.example/" },
          { field: "industries" as const, basis: "stated" as const, value: "Freight firms", mentions: 2, pages: 1, candidates: 4, snippet: "Our clients include regional freight firms and online retailers.", source_url: "https://brightpath.example/clients" },
          { field: "countries" as const, basis: "stated" as const, value: "GB", mentions: 4, pages: 3, candidates: 2, snippet: "serving companies across the UK and Ireland", source_url: "https://brightpath.example/about" },
          { field: "countries" as const, basis: "stated" as const, value: "IE", mentions: 2, pages: 2, candidates: 2, snippet: "serving companies across the UK and Ireland", source_url: "https://brightpath.example/about" },
          { field: "employees" as const, basis: "stated" as const, value: "20 to 250", snippet: "small and mid-sized businesses with 20 to 250 employees", source_url: "https://brightpath.example/services" },
          { field: "signals" as const, basis: "stated" as const, value: "expansion", snippet: "We help growing logistics and retail companies win more customers online.", source_url: "https://brightpath.example/" },
          { field: "exclusions" as const, basis: "stated" as const, value: "Gambling", snippet: "We do not work with gambling or tobacco companies.", source_url: "https://brightpath.example/clients" },
          { field: "exclusions" as const, basis: "stated" as const, value: "Tobacco", snippet: "We do not work with gambling or tobacco companies.", source_url: "https://brightpath.example/clients" },
        ],
        created_by: db.user.email,
        created_at: new Date().toISOString(),
      };
      db.icpVersions.push(icp);
      saveMockDb();
      return HttpResponse.json({ icp, pages_read: 4, warnings: [] }, { status: 201 });
    }),
    http.post("*/api/icp", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = IcpInput.safeParse(await request.json());
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsFrom(parsed.error.issues));
      const version = {
        id: `icp_${db.icpVersions.length + 1}`,
        version: db.icpVersions.length + 1,
        criteria: parsed.data,
        source: "manual" as const,
        evidence: [],
        created_by: db.user.email,
        created_at: new Date().toISOString(),
      };
      db.icpVersions.push(version);
      saveMockDb();
      return HttpResponse.json(version, { status: 201 });
    }),
    ...m2Handlers(db),
    ...researchHandlers(db),
    ...evidenceHandlers(db),
  ];
}

/** Milestone 2 routes (route table: lib/contracts/company.ts). Roles follow the contract header comment. */
function m2Handlers(db: MockDb) {
  const guardRoles = (allowed: Role[], what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", `Your role does not allow you to ${what}.`);
    return null;
  };
  const NOT_FOUND = () => fail(404, "NOT_FOUND", "We could not find that.");
  const summary = (c: CompanyDetail) => ({
    id: c.id,
    name: c.name,
    domain: c.domain,
    country: c.country,
    employees: c.employees,
    status: c.status,
    hold_reason: c.hold_reason,
    possible_duplicate_of: c.possible_duplicate_of,
    created_at: c.created_at,
  });
  const importSummary = (i: ImportDetail) => ({ id: i.id, file_name: i.file_name, status: i.status, counts: i.counts, attested_at: i.attested_at, created_at: i.created_at });
  const invalid = (issues: Parameters<typeof fieldsFrom>[0]) => fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fieldsFrom(issues));

  function upload(list: ListEntry[], kind: "suppression" | "clients", input: UploadListInput) {
    let added = 0;
    let skipped_invalid = 0;
    let skipped_existing = 0;
    for (const raw of input.values) {
      const type = input.type;
      const value = type === "domain" ? normalizeDomain(raw) : raw.trim().toLowerCase();
      const ok = type === "domain" ? /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value) : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
      if (!ok || (kind === "clients" && type === "email")) {
        skipped_invalid += 1;
      } else if (list.some((e) => e.type === type && e.value === value)) {
        skipped_existing += 1;
      } else {
        list.unshift({ id: `${kind === "clients" ? "cl" : "sup"}_${Date.now().toString(36)}${list.length}`, type, value, reason: input.reason ?? null, added_at: new Date().toISOString() });
        added += 1;
      }
    }
    let companies_suppressed = 0;
    if (kind === "suppression") {
      for (const c of db.companies) {
        const hit = db.suppression.some((e) => (e.type === "domain" ? c.domain === e.value || c.domain.endsWith(`.${e.value}`) : c.contacts.some((k) => k.email === e.value)));
        if (hit && c.status !== "SUPPRESSED") {
          c.status = "SUPPRESSED";
          c.hold_reason = null;
          companies_suppressed += 1;
        }
      }
    }
    saveMockDb();
    return { added, skipped_invalid, skipped_existing, companies_suppressed };
  }

  return [
    http.post("*/api/imports", async ({ request }) => {
      const denied = guardRoles(["admin", "researcher"], "import companies");
      if (denied) return denied;
      const parsed = CreateImportInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const out = runImport(db, parsed.data.file_name, parsed.data.csv);
      if (!out.ok) return fail(400, "VALIDATION_FAILED", out.message, { csv: out.message });
      saveMockDb();
      return HttpResponse.json(importSummary(out.detail), { status: 201 });
    }),
    http.get("*/api/imports", () => guardRoles(["admin", "researcher", "reviewer"], "see imports") ?? HttpResponse.json({ imports: db.imports.map(importSummary) })),
    http.get("*/api/imports/:id", ({ params }) => {
      const denied = guardRoles(["admin", "researcher", "reviewer"], "see imports");
      if (denied) return denied;
      const found = db.imports.find((i) => i.id === params.id);
      return found ? HttpResponse.json(found) : NOT_FOUND();
    }),
    http.post("*/api/companies", async ({ request }) => {
      const denied = guardRoles(["admin", "researcher"], "add companies");
      if (denied) return denied;
      const parsed = ManualCompanyInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const result = processRow(db, manualRow(parsed.data), new Map());
      saveMockDb();
      return HttpResponse.json(result, { status: 201 });
    }),
    http.get("*/api/companies", ({ request }) => {
      const denied = guardRoles(["admin", "researcher", "reviewer"], "see companies");
      if (denied) return denied;
      const url = new URL(request.url);
      const q = CompanyListQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!q.success) return invalid(q.error.issues);
      const { status, page, page_size } = q.data;
      const needle = (q.data.q ?? "").toLowerCase();
      const hits = db.companies.filter((c) => (!status || c.status === status) && (!needle || c.name.toLowerCase().includes(needle) || c.domain.includes(needle)));
      const slice = hits.slice((page - 1) * page_size, page * page_size);
      return HttpResponse.json({ companies: slice.map(summary), total: hits.length, page, page_size });
    }),
    http.get("*/api/companies/:id", ({ params }) => {
      const denied = guardRoles(["admin", "researcher", "reviewer"], "see companies");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      return c ? HttpResponse.json({ ...summary(c), source_of_record: c.source_of_record, collected_on: c.collected_on, notes: c.notes, contacts: c.contacts }) : NOT_FOUND();
    }),
    http.post("*/api/companies/:id/hold", async ({ params, request }) => {
      const denied = guardRoles(["admin", "reviewer"], "place a hold");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      if (!c) return NOT_FOUND();
      const parsed = HoldInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      if (FINAL_BLOCKING_STATUSES.includes(c.status)) return fail(409, "CONFLICT", "This company is suppressed, an existing client or a duplicate, so a hold changes nothing.");
      c.status = "ON_HOLD";
      c.hold_reason = "MANUAL";
      saveMockDb();
      return HttpResponse.json({ ...summary(c), source_of_record: c.source_of_record, collected_on: c.collected_on, notes: c.notes, contacts: c.contacts });
    }),
    http.delete("*/api/companies/:id/hold", ({ params }) => {
      const denied = guardRoles(["admin", "reviewer"], "release a hold");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      if (!c) return NOT_FOUND();
      if (c.status !== "ON_HOLD") return fail(409, "CONFLICT", "This company is not on hold.");
      c.status = "IMPORTED";
      c.hold_reason = null;
      saveMockDb();
      return HttpResponse.json({ ...summary(c), source_of_record: c.source_of_record, collected_on: c.collected_on, notes: c.notes, contacts: c.contacts });
    }),
    http.get("*/api/lists/suppression", () => guardRoles(["admin", "researcher", "reviewer"], "see the lists") ?? HttpResponse.json({ entries: db.suppression })),
    http.post("*/api/lists/suppression", async ({ request }) => {
      const denied = guardRoles(["admin"], "change the suppression list");
      if (denied) return denied;
      const parsed = UploadListInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      return HttpResponse.json(upload(db.suppression, "suppression", parsed.data), { status: 201 });
    }),
    http.delete("*/api/lists/suppression/:id", ({ params }) => {
      const denied = guardRoles(["admin"], "change the suppression list");
      if (denied) return denied;
      const i = db.suppression.findIndex((e) => e.id === params.id);
      if (i < 0) return NOT_FOUND();
      db.suppression.splice(i, 1);
      saveMockDb();
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("*/api/lists/clients", () => guardRoles(["admin", "researcher", "reviewer"], "see the lists") ?? HttpResponse.json({ entries: db.clients })),
    http.post("*/api/lists/clients", async ({ request }) => {
      const denied = guardRoles(["admin"], "change the client list");
      if (denied) return denied;
      const parsed = UploadListInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      return HttpResponse.json(upload(db.clients, "clients", parsed.data), { status: 201 });
    }),
    http.delete("*/api/lists/clients/:id", ({ params }) => {
      const denied = guardRoles(["admin"], "change the client list");
      if (denied) return denied;
      const i = db.clients.findIndex((e) => e.id === params.id);
      if (i < 0) return NOT_FOUND();
      db.clients.splice(i, 1);
      saveMockDb();
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
