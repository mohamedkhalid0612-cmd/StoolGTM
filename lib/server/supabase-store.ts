/**
 * Supabase implementation of Store + Deps. Server only.
 * - `userClient` uses the caller's session (RLS applies): reads and writes made on behalf of the user.
 * - `serviceClient` (secret key, from process.env only) bypasses RLS and is used ONLY for: creating the
 *   organization and first membership, invitations, activating an accepted invitation, the caller's OWN
 *   membership lookup (invited rows are hidden by RLS), reading auth emails, cross-organization existence
 *   checks, and the insert-only audit log.
 */
import { createOutreachQualificationMethods } from "./outreach-qualification-store";
import { LyaEvidenceComparison } from "@/lib/contracts/discovery";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { IcpAnalysis, IcpDraftInput, IcpInput, IcpProfile, ImportCounts, type CompanyStatus, type HoldReason, type ImportRow, type ImportSummary, type ListEntry, type Role, type RowFlag } from "@/lib/contracts";
import type { Candidate, DiscoveryCounts, DiscoveryRun, IcpSignal, OfferKind } from "@/lib/contracts";
import type { IcpRow } from "@/lib/domain/icp";
import type { MentionsSnapshot } from "@/lib/domain/mentions";
import type { OfferContent, OfferRow, OfferSelectionRow } from "@/lib/domain/offers";
import { scoreColumnsFor, type StoredFinding, type StoredScore } from "@/lib/domain/evidence";
import { readCaps, type RunLogRow, type RunRow } from "@/lib/domain/run";
import { createDashboardMethods } from "./dashboard-store";
import type { Deps } from "./deps";
import { ApiError } from "./errors";
import { createSupabaseNotificationsMethods } from "./notifications-store";
import { createHeldListMethods } from "./held-list-store";
import { createInsightsMethods } from "./insights-store";
import { createDraftMethods } from "./draft-store";
import { createPersonaMethods } from "./persona-store";
import { createOutreachMethods } from "./outreach-store";
import { createCampaignMethods } from "./campaign-store";
import { createLinkedinMethods } from "./linkedin-store";
import { autopilotActive } from "./actor";
import { createAutopilotMethods } from "./autopilot-store";
import { createReplyMethods } from "./reply-store";
import { createUsageMethods } from "./usage-store";
import { createPrivacyMethods } from "./privacy-store";
import { createOrgCancelMethods } from "./org-cancel-store";
import { createAuditReadMethods } from "./audit-read-store";
import type { AuditEvent, AuthUser, CompanyRow, ContactRow, GateSnapshot, IcpInsertExtra, InsertCompanyResult, InsertIcpResult, M2Store, M3Store, M4Store, M4bStore, M4dStore, MentionsStore, MemberRow, MembershipInfo, NewCompany, NewListEntry, Store } from "./store";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new ApiError("INTERNAL", "Server is not configured.");
  return v;
}

async function userClient(): Promise<SupabaseClient> {
  // CR-018: while the Autopilot acts there is NO signed-in person and so no session to read (the database would answer 42501 to the anonymous role). The system acts with the service role instead.
  // This is safe only because every method that calls `userClient` also filters by the verified organization id itself (checked for each of them: ERR-CO-025), so the missing row-level policy is not
  // what keeps one organization's rows from another. A new method that reads through this client MUST keep filtering by the organization id.
  if (autopilotActive()) return serviceClient();
  const jar = await cookies();
  return createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) jar.set(name, value, options);
        } catch {
          // Called from a context that cannot set cookies; session refresh happens elsewhere.
        }
      },
    },
  });
}

const ICP_COLUMNS = "id, version, criteria, source, evidence, profile, analysis, complete, created_by, created_at";

function icpRowOf(r: Record<string, unknown>): IcpRow {
  const profile = IcpProfile.safeParse(r.profile);
  const analysis = IcpAnalysis.safeParse(r.analysis);
  return {
    id: r.id as string,
    version: r.version as number,
    criteria: IcpDraftInput.parse(r.criteria),
    source: r.source as IcpRow["source"],
    evidence: (r.evidence ?? []) as IcpRow["evidence"],
    profile: r.profile && profile.success ? profile.data : null,
    analysis: r.analysis && analysis.success ? analysis.data : null,
    complete: (r.complete as boolean | null) ?? true,
    created_by: (r.created_by as string | null) ?? null,
    created_at: r.created_at as string,
  };
}

function serviceClient(): SupabaseClient {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Logs only the error code (never row data or secrets) and fails the request safely. */
function fail(where: string, error: { code?: string } | null): never {
  console.error(`Database error in ${where}:`, error?.code ?? "unknown");
  throw new ApiError("INTERNAL", "Something went wrong. Please try again.");
}

const UNIQUE_VIOLATION = "23505";
const FK_VIOLATION = "23503";
const PAGE = 1000; // PostgREST returns at most 1,000 rows per request
const INSERT_CHUNK = 200;

/** Reads every row of a query, 1,000 at a time. `build(from, to)` must return the range-limited query. */
async function fetchAll<T>(where: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) fail(where, error);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const COMPANY_COLUMNS = "id, name, domain_normalized, country, employees, status, hold_reason, possible_duplicate_of, created_at, source_of_record, collected_on, notes";

interface CompanyDbRow {
  id: string;
  name: string;
  domain_normalized: string;
  country: string;
  employees: number | null;
  status: CompanyStatus;
  hold_reason: HoldReason | null;
  possible_duplicate_of: string | null;
  created_at: string;
  source_of_record: string;
  collected_on: string;
  notes: string | null;
}

function toCompanyRow(r: CompanyDbRow): CompanyRow {
  return {
    id: r.id, name: r.name, domain: r.domain_normalized, country: r.country, employees: r.employees, status: r.status, hold_reason: r.hold_reason,
    possible_duplicate_of: r.possible_duplicate_of, created_at: r.created_at, source_of_record: r.source_of_record, collected_on: r.collected_on, notes: r.notes,
  };
}

function companyInsert(orgId: string, n: NewCompany, dropPossibleDuplicate = false) {
  return {
    id: n.id, org_id: orgId, name: n.name, domain_normalized: n.domain, company_number: n.companyNumber, country: n.country, employees: n.employees,
    source_of_record: n.sourceOfRecord, collected_on: n.collectedOn, status: n.status, hold_reason: n.holdReason,
    possible_duplicate_of: dropPossibleDuplicate ? null : n.possibleDuplicateOf, notes: n.notes,
  };
}

/** Contacts and automatic holds for companies that were just inserted. */
async function insertChildren(db: SupabaseClient, orgId: string, items: NewCompany[]): Promise<void> {
  const contacts = items.filter((n) => n.contact).map((n) => ({ org_id: orgId, company_id: n.id, role: n.contact!.role, email: n.contact!.email, email_status: n.contact!.emailStatus }));
  const holds = items.filter((n) => n.status === "ON_HOLD" && n.holdReason).map((n) => ({ org_id: orgId, company_id: n.id, reason: n.holdReason, placed_by: n.placedBy, prior_status: "IMPORTED" }));
  if (contacts.length > 0) {
    const { error } = await db.from("contacts").insert(contacts);
    if (error) fail("insertCompanies.contacts", error);
  }
  if (holds.length > 0) {
    // Automatic holds (personal-data risk, unknown region) are placed by the SERVER; users may only place MANUAL holds (RLS, rls-matrix.md).
    const { error } = await serviceClient().from("holds").insert(holds);
    if (error) fail("insertCompanies.holds", error);
  }
}

const LIST_TABLE = { suppression: "suppression_entries", clients: "client_entries" } as const;
const OTHER_ORG_TABLE = { company: "companies", import: "import_jobs", suppression: "suppression_entries", client: "client_entries", run: "research_runs", offer: "offers", discovery_run: "discovery_runs", draft: "drafts", outreach: "outreach_messages", campaign: "campaigns", linkedin_contact: "outreach_contacts", linkedin_task: "linkedin_tasks", companion_device: "companion_devices", reply: "replies" } as const;

/** PostgREST `or()` filter values: drop characters that would change the filter's meaning. */
function safeSearch(q: string): string {
  return q.replace(/[%,()*\\"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/**
 * Milestone 2 data access. Tenant tables use the caller's session (RLS applies; every query also filters by org_id).
 * The service role is used only for reference data (freemail_domains) and the cross-organization existence check
 * that feeds the audit log. Column names match supabase/migrations/20261123000100_be_m0_schema_draft.sql plus
 * the additions in 20261125010100_be_m2_import_support.sql.
 */
function createM2Methods(): M2Store {
  return {
    async loadGateSnapshot(orgId): Promise<GateSnapshot> {
      const db = await userClient();
      const companies = await fetchAll<{ id: string; name: string; domain_normalized: string; company_number: string | null }>("loadGateSnapshot.companies", (a, b) =>
        db.from("companies").select("id, name, domain_normalized, company_number").eq("org_id", orgId).order("id").range(a, b),
      );
      const sup = await fetchAll<{ type: "domain" | "email"; value: string }>("loadGateSnapshot.suppression", (a, b) =>
        db.from("suppression_entries").select("type, value").eq("org_id", orgId).order("id").range(a, b),
      );
      const cl = await fetchAll<{ domain: string }>("loadGateSnapshot.clients", (a, b) => db.from("client_entries").select("domain").eq("org_id", orgId).order("id").range(a, b));
      const fm = await fetchAll<{ domain: string }>("loadGateSnapshot.freemail", (a, b) => serviceClient().from("freemail_domains").select("domain").order("domain").range(a, b));
      return {
        companies: companies.map((c) => ({ id: c.id, name: c.name, domain: c.domain_normalized, companyNumber: c.company_number })),
        suppression: sup,
        clients: cl.map((c) => c.domain),
        freemail: fm.map((f) => f.domain),
      };
    },

    // Import records are written by the SERVER (service role, organization id from the verified session): the database
    // gives users read access only, so nobody can forge or edit attestation evidence (rls-matrix.md, 42501 otherwise).
    async createImportJob(orgId, input) {
      const { data, error } = await serviceClient()
        .from("import_jobs")
        .insert({ org_id: orgId, file_name: input.fileName, attested_by: input.attestedBy, attested_at: input.attestedAt, status: "processing" })
        .select("id, created_at")
        .single();
      if (error || !data) fail("createImportJob", error);
      return { id: data.id as string, created_at: data.created_at as string };
    },

    async insertCompanies(orgId, items) {
      const db = await userClient();
      const results: InsertCompanyResult[] = new Array(items.length);
      const failedIds = new Set<string>();
      for (const [ci, chunk] of chunks(items, INSERT_CHUNK).entries()) {
        const base = ci * INSERT_CHUNK;
        const { error } = await db.from("companies").insert(chunk.map((n) => companyInsert(orgId, n)));
        if (!error) {
          await insertChildren(db, orgId, chunk);
          chunk.forEach((_, i) => (results[base + i] = { ok: true }));
          continue;
        }
        if (error.code !== UNIQUE_VIOLATION) fail("insertCompanies", error);
        // A unique index refused something in this batch: retry one by one so only the guilty rows become duplicates.
        for (const [i, n] of chunk.entries()) {
          const one = await db.from("companies").insert(companyInsert(orgId, n, n.possibleDuplicateOf !== null && failedIds.has(n.possibleDuplicateOf)));
          if (!one.error) {
            await insertChildren(db, orgId, [n]);
            results[base + i] = { ok: true };
          } else if (one.error.code === UNIQUE_VIOLATION) {
            failedIds.add(n.id);
            results[base + i] = { ok: false, taken: `${one.error.message} ${one.error.details ?? ""}`.includes("company_number") ? "company_number" : "domain" };
          } else {
            fail(one.error.code === FK_VIOLATION ? "insertCompanies.fk" : "insertCompanies.one", one.error);
          }
        }
      }
      return results;
    },

    async findCompanyIdByKey(orgId, key) {
      const db = await userClient();
      if (key.domain) {
        const { data, error } = await db.from("companies").select("id").eq("org_id", orgId).eq("domain_normalized", key.domain).maybeSingle();
        if (error) fail("findCompanyIdByKey.domain", error);
        if (data) return data.id as string;
      }
      if (key.companyNumber) {
        const { data, error } = await db.from("companies").select("id").eq("org_id", orgId).eq("company_number", key.companyNumber).maybeSingle();
        if (error) fail("findCompanyIdByKey.number", error);
        if (data) return data.id as string;
      }
      return null;
    },

    async insertImportRows(orgId, importId, rows) {
      const db = serviceClient();
      for (const chunk of chunks(rows, 500)) {
        const { error } = await db.from("import_rows").insert(chunk.map((r) => ({ import_id: importId, org_id: orgId, row_number: r.row_number, result: r.result, reason: r.reason ?? null, company_id: r.company_id ?? null, flags: r.flags })));
        if (error) fail("insertImportRows", error);
      }
    },

    async finishImportJob(orgId, importId, status, counts) {
      const { error } = await serviceClient().from("import_jobs").update({ status, counts }).eq("org_id", orgId).eq("id", importId);
      if (error) fail("finishImportJob", error);
    },

    async listImports(orgId) {
      const { data, error } = await (await userClient())
        .from("import_jobs")
        .select("id, file_name, status, counts, attested_at, created_at")
        .eq("org_id", orgId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) fail("listImports", error);
      return (data ?? []).map(toImportSummary);
    },

    async getImport(orgId, importId) {
      const { data, error } = await (await userClient()).from("import_jobs").select("id, file_name, status, counts, attested_at, created_at").eq("org_id", orgId).eq("id", importId).maybeSingle();
      if (error) fail("getImport", error);
      return data ? toImportSummary(data) : null;
    },

    async listImportRows(orgId, importId) {
      const db = await userClient();
      const rows = await fetchAll<{ row_number: number; result: ImportRow["result"]; reason: string | null; company_id: string | null; flags: RowFlag[] | null }>("listImportRows", (a, b) =>
        db.from("import_rows").select("row_number, result, reason, company_id, flags").eq("org_id", orgId).eq("import_id", importId).order("row_number").range(a, b),
      );
      return rows.map((r) => ({ row_number: r.row_number, result: r.result, ...(r.reason ? { reason: r.reason } : {}), ...(r.company_id ? { company_id: r.company_id } : {}), flags: r.flags ?? [] }));
    },

    async listCompanies(orgId, f) {
      let q = (await userClient()).from("companies").select(COMPANY_COLUMNS, { count: "exact" }).eq("org_id", orgId);
      if (f.status) q = q.eq("status", f.status);
      const term = f.q ? safeSearch(f.q) : "";
      if (term) q = q.or(`name.ilike.%${term}%,domain_normalized.ilike.%${term}%`);
      const from = (f.page - 1) * f.pageSize;
      const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, from + f.pageSize - 1);
      if (error) fail("listCompanies", error);
      return { rows: ((data ?? []) as unknown as CompanyDbRow[]).map(toCompanyRow), total: count ?? 0 };
    },

    async getCompany(orgId, companyId) {
      const db = await userClient();
      const { data, error } = await db.from("companies").select(COMPANY_COLUMNS).eq("org_id", orgId).eq("id", companyId).maybeSingle();
      if (error) fail("getCompany", error);
      if (!data) return null;
      const { data: contacts, error: e2 } = await db.from("contacts").select("id, role, email, email_status").eq("org_id", orgId).eq("company_id", companyId).order("created_at");
      if (e2) fail("getCompany.contacts", e2);
      return { company: toCompanyRow(data as unknown as CompanyDbRow), contacts: (contacts ?? []) as ContactRow[] };
    },

    async existsInOtherOrg(kind, id, orgId) {
      // Service role on purpose: RLS hides other organizations' rows, and this check only feeds the audit log.
      const { data, error } = await serviceClient().from(OTHER_ORG_TABLE[kind]).select("id").eq("id", id).neq("org_id", orgId).limit(1);
      if (error) fail("existsInOtherOrg", error);
      return (data ?? []).length > 0;
    },

    async listEntries(orgId, kind): Promise<ListEntry[]> {
      const db = await userClient();
      if (kind === "suppression") {
        const rows = await fetchAll<{ id: string; type: "domain" | "email"; value: string; reason: string | null; added_at: string }>("listEntries.suppression", (a, b) =>
          db.from("suppression_entries").select("id, type, value, reason, added_at").eq("org_id", orgId).order("added_at", { ascending: false }).order("id").range(a, b),
        );
        return rows;
      }
      const rows = await fetchAll<{ id: string; domain: string; added_at: string }>("listEntries.clients", (a, b) =>
        db.from("client_entries").select("id, domain, added_at").eq("org_id", orgId).order("added_at", { ascending: false }).order("id").range(a, b),
      );
      return rows.map((r) => ({ id: r.id, type: "domain" as const, value: r.domain, reason: null, added_at: r.added_at }));
    },

    async addEntries(orgId, kind, entries, reason, addedBy) {
      const db = await userClient();
      const added: NewListEntry[] = [];
      for (const chunk of chunks(entries, 500)) {
        if (kind === "suppression") {
          const { data, error } = await db
            .from("suppression_entries")
            .upsert(chunk.map((e) => ({ org_id: orgId, type: e.type, value: e.value, reason, added_by: addedBy })), { onConflict: "org_id,type,value", ignoreDuplicates: true })
            .select("type, value");
          if (error) fail("addEntries.suppression", error);
          added.push(...((data ?? []) as NewListEntry[]));
        } else {
          const { data, error } = await db
            .from("client_entries")
            .upsert(chunk.map((e) => ({ org_id: orgId, domain: e.value })), { onConflict: "org_id,domain", ignoreDuplicates: true })
            .select("domain");
          if (error) fail("addEntries.clients", error);
          added.push(...((data ?? []) as { domain: string }[]).map((r) => ({ type: "domain" as const, value: r.domain })));
        }
      }
      return added;
    },

    async removeEntry(orgId, kind, id) {
      const { data, error } = await (await userClient()).from(LIST_TABLE[kind]).delete().eq("org_id", orgId).eq("id", id).select("id");
      if (error) fail("removeEntry", error);
      return (data ?? []).length > 0;
    },

    async listContactEmails(orgId) {
      const db = await userClient();
      const rows = await fetchAll<{ company_id: string; email: string }>("listContactEmails", (a, b) =>
        db.from("contacts").select("company_id, email").eq("org_id", orgId).not("email", "is", null).order("id").range(a, b),
      );
      return rows.map((r) => ({ companyId: r.company_id, email: r.email }));
    },

    async companiesForSuppression(orgId) {
      const db = await userClient();
      const rows = await fetchAll<{ id: string; domain_normalized: string; status: CompanyStatus }>("companiesForSuppression", (a, b) =>
        db.from("companies").select("id, domain_normalized, status").eq("org_id", orgId).order("id").range(a, b),
      );
      return rows.map((r) => ({ id: r.id, domain: r.domain_normalized, status: r.status }));
    },

    async setCompaniesStatus(orgId, ids, status) {
      const db = await userClient();
      for (const chunk of chunks(ids, 100)) {
        const { error } = await db.from("companies").update({ status, hold_reason: null, updated_at: new Date().toISOString() }).eq("org_id", orgId).in("id", chunk);
        if (error) fail("setCompaniesStatus", error);
      }
    },

    async placeHold(orgId, companyId, hold) {
      const db = await userClient();
      const { error } = await db.from("holds").insert({ org_id: orgId, company_id: companyId, reason: hold.reason, note: hold.note, placed_by: hold.placedBy, prior_status: hold.priorStatus });
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return false; // an open hold already exists
        fail("placeHold", error);
      }
      const { error: e2 } = await db.from("companies").update({ status: "ON_HOLD", hold_reason: hold.reason, updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", companyId);
      if (e2) fail("placeHold.company", e2);
      return true;
    },

    async releaseHold(orgId, companyId, releasedBy) {
      const db = await userClient();
      const { data, error } = await db
        .from("holds")
        .update({ released_at: new Date().toISOString(), released_by: releasedBy })
        .eq("org_id", orgId)
        .eq("company_id", companyId)
        .is("released_at", null)
        .select("prior_status");
      if (error) fail("releaseHold", error);
      if (!data || data.length === 0) return null;
      const restored = ((data[0] as { prior_status: string | null }).prior_status ?? "IMPORTED") as CompanyStatus;
      const { error: e2 } = await db.from("companies").update({ status: restored, hold_reason: null, updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", companyId);
      if (e2) fail("releaseHold.company", e2);
      return restored;
    },
  };
}

/**
 * Name and arguments of the service-role-only queue function that WS-AI documents in its M3 migration (`*_ai_m3_*.sql`).
 * Written against the documented name; if WS-AI's final name differs, change these two constants only.
 */
export const ENQUEUE_RESEARCH_FUNCTION = "enqueue_research_run";
// The queue function takes the run id only (WS-AI migration 20261126020000): it checks the run exists and is QUEUED. orgId stays in the signature for the port.
const enqueueArgs = (_orgId: string, runId: string) => ({ p_run_id: runId });

const RUN_COLUMNS = "id, company_id, status, message, pages_fetched, attempts, cancel_requested, partial, started_at, ended_at, created_at";
const ACTIVE = ["QUEUED", "RESEARCHING"];

/**
 * Milestone 3: research runs. Users only READ these tables; every write is made here with the SERVICE role, scoped by the
 * verified organization id (rls-matrix.md, ERR-CO-025). Nothing here reads the request session, so the background runner
 * can use it after the response has been sent.
 */
function createM3Methods(): M3Store {
  const db = serviceClient;
  const one = (r: unknown) => (r as RunRow | null) ?? null;
  return {
    async latestIcp(orgId) {
      const { data, error } = await db().from("icp_versions").select("version, criteria").eq("org_id", orgId).eq("complete", true).order("version", { ascending: false }).limit(1);
      if (error) fail("latestIcp", error);
      const row = data?.[0];
      if (!row) return null;
      const parsed = IcpInput.safeParse(row.criteria);
      return parsed.success ? { version: row.version as number, criteria: parsed.data } : null;
    },

    async getRunCompany(orgId, companyId) {
      const { data, error } = await db().from("companies").select("id, name, domain_normalized, country, employees, status").eq("org_id", orgId).eq("id", companyId).maybeSingle();
      if (error) fail("getRunCompany", error);
      return data ? { id: data.id, name: data.name, domain: data.domain_normalized, country: data.country, employees: (data.employees as number | null) ?? null, status: data.status as CompanyStatus } : null;
    },

    async renameCompany(orgId, companyId, name) {
      const { error } = await db().from("companies").update({ name }).eq("org_id", orgId).eq("id", companyId);
      if (error) fail("renameCompany", error);
    },

    async getOrgCaps(orgId) {
      const { data, error } = await db().from("organizations").select("caps").eq("id", orgId).maybeSingle();
      if (error) fail("getOrgCaps", error);
      return readCaps(data?.caps);
    },

    async getUsage(orgId, period, metric) {
      const { data, error } = await db().from("usage_counters").select("used").eq("org_id", orgId).eq("period", period).eq("metric", metric).maybeSingle();
      if (error) fail("getUsage", error);
      return (data?.used as number | undefined) ?? 0;
    },

    async incrementUsage(orgId, period, metric) {
      const { data, error } = await db().rpc("increment_usage_counter", { p_org_id: orgId, p_period: period, p_metric: metric });
      if (error) fail("incrementUsage", error);
      return data as number;
    },

    async insertRun(orgId, companyId, message) {
      const { data, error } = await db().from("research_runs").insert({ org_id: orgId, company_id: companyId, status: "QUEUED", message }).select(RUN_COLUMNS).single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "active_exists" };
        fail("insertRun", error);
      }
      return { ok: true, run: data as unknown as RunRow };
    },

    async getRun(orgId, runId) {
      const { data, error } = await db().from("research_runs").select(RUN_COLUMNS).eq("org_id", orgId).eq("id", runId).maybeSingle();
      if (error) fail("getRun", error);
      return one(data);
    },

    async getActiveRun(orgId, companyId) {
      const { data, error } = await db().from("research_runs").select(RUN_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).in("status", ACTIVE).maybeSingle();
      if (error) fail("getActiveRun", error);
      return one(data);
    },

    async getLatestRun(orgId, companyId) {
      const { data, error } = await db().from("research_runs").select(RUN_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).order("created_at", { ascending: false }).limit(1);
      if (error) fail("getLatestRun", error);
      return one(data?.[0]);
    },

    async listRunLog(orgId, runId, limit) {
      const { data, error } = await db().from("run_log_entries").select("id, at, event, url, http_status, robots_decision, details").eq("org_id", orgId).eq("run_id", runId).order("id", { ascending: true }).limit(limit);
      if (error) fail("listRunLog", error);
      return (data ?? []) as RunLogRow[];
    },

    async appendRunLog(orgId, runId, e) {
      const { error } = await db().from("run_log_entries").insert({
        org_id: orgId, run_id: runId, event: e.event, url: e.url ?? null, http_status: e.http_status ?? null, robots_decision: e.robots_decision ?? null, details: e.details ?? {},
      });
      if (error) fail("appendRunLog", error);
    },

    async claimRun(orgId, runId) {
      const current = await this.getRun(orgId, runId);
      if (!current || current.status !== "QUEUED") return null;
      // Optimistic update: only the caller that still sees the same status and attempts wins.
      const { data, error } = await db()
        .from("research_runs")
        .update({ status: "RESEARCHING", attempts: current.attempts + 1, started_at: current.started_at ?? new Date().toISOString(), message: "Reading the company's website" })
        .eq("org_id", orgId)
        .eq("id", runId)
        .eq("status", "QUEUED")
        .eq("attempts", current.attempts)
        .select(RUN_COLUMNS);
      if (error) fail("claimRun", error);
      return one(data?.[0]);
    },

    async requestRunCancel(orgId, runId) {
      const { data, error } = await db().from("research_runs").update({ cancel_requested: true }).eq("org_id", orgId).eq("id", runId).in("status", ACTIVE).select("id");
      if (error) fail("requestRunCancel", error);
      return (data ?? []).length > 0;
    },

    async cancelQueuedRun(orgId, runId, message) {
      const { data, error } = await db()
        .from("research_runs")
        .update({ status: "CANCELLED", cancel_requested: true, ended_at: new Date().toISOString(), message })
        .eq("org_id", orgId)
        .eq("id", runId)
        .eq("status", "QUEUED")
        .select("id");
      if (error) fail("cancelQueuedRun", error);
      return (data ?? []).length > 0;
    },

    async finishRun(orgId, runId, f) {
      const { data, error } = await db()
        .from("research_runs")
        .update({ status: f.status, pages_fetched: Math.max(0, Math.min(10, f.pagesFetched)), message: f.message.slice(0, 300), partial: f.partial, ended_at: new Date().toISOString() })
        .eq("org_id", orgId)
        .eq("id", runId)
        .eq("status", "RESEARCHING")
        .select("id");
      if (error) fail("finishRun", error);
      return (data ?? []).length > 0;
    },

    async requeueRun(orgId, runId, message) {
      const { data, error } = await db().from("research_runs").update({ status: "QUEUED", message: message.slice(0, 300) }).eq("org_id", orgId).eq("id", runId).eq("status", "RESEARCHING").select("id");
      if (error) fail("requeueRun", error);
      return (data ?? []).length > 0;
    },

    async retryRun(orgId, runId, message) {
      const { data, error } = await db()
        .from("research_runs")
        .update({ status: "QUEUED", message, cancel_requested: false, ended_at: null })
        .eq("org_id", orgId)
        .eq("id", runId)
        .eq("status", "FAILED")
        .select("id");
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return "active_exists";
        fail("retryRun", error);
      }
      return (data ?? []).length > 0 ? "ok" : "not_failed";
    },

    async setCompanyStatus(orgId, companyId, status) {
      const { error } = await db().from("companies").update({ status, updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", companyId);
      if (error) fail("setCompanyStatus", error);
    },

    async enqueueRun(orgId, runId) {
      const { error } = await db().rpc(ENQUEUE_RESEARCH_FUNCTION, enqueueArgs(orgId, runId));
      if (error) fail("enqueueRun", error);
    },
  };
}

const FINDING_COLUMNS = "id, claim, field, label, source_url, retrieved_at, published_on, snippet, signal_type, resolution, run_id";

/**
 * Milestone 4: findings and scores. Users only READ these tables; every write is made with the SERVICE role scoped by the verified
 * organization id. The multi-row writes are single SQL functions (atomic): `replace_company_findings` and `apply_conflict_resolution`
 * (migration `20261127010000_be_m4_evidence_support.sql`).
 */
function createM4Methods(): M4Store {
  const db = serviceClient;
  return {
    async loadEvidence(orgId, companyId) {
      const { data, error } = await db().from("findings").select(FINDING_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(500);
      if (error) fail("loadEvidence", error);
      const rows: StoredFinding[] = (data ?? []).map((r) => ({
        id: r.id as string,
        claim: r.claim as string,
        label: r.label as StoredFinding["label"],
        ...(r.field ? { field: r.field as string } : {}),
        ...(r.source_url ? { source_url: r.source_url as string } : {}),
        ...(r.retrieved_at ? { retrieved_at: r.retrieved_at as string } : {}),
        ...(r.published_on ? { published_on: r.published_on as string } : {}),
        ...(r.snippet ? { snippet: r.snippet as string } : {}),
        ...(r.signal_type ? { signal_type: r.signal_type as StoredFinding["signal_type"] } : {}),
        resolution: (r.resolution as StoredFinding["resolution"]) ?? null,
      }));
      const runId = ((data ?? [])[0]?.run_id as string | null | undefined) ?? null;
      let injectionFlagged = false;
      if (runId) {
        const { data: run, error: e2 } = await db().from("research_runs").select("injection_flagged").eq("org_id", orgId).eq("id", runId).maybeSingle();
        if (e2) fail("loadEvidence.run", e2);
        injectionFlagged = run?.injection_flagged === true;
      }
      return { runId, injectionFlagged, rows };
    },

    async replaceFindings(orgId, companyId, runId, findings, injectionFlagged) {
      const { error } = await db().rpc("replace_company_findings", { p_org_id: orgId, p_company_id: companyId, p_run_id: runId, p_findings: findings, p_injection: injectionFlagged });
      if (error) fail("replaceFindings", error);
    },

    async getScore(orgId, companyId) {
      const { data, error } = await db().from("scores").select("run_id, icp_version, status, reason, usable_facts, criteria, summary, created_at").eq("org_id", orgId).eq("company_id", companyId).maybeSingle();
      if (error) fail("getScore", error);
      return (data as StoredScore | null) ?? null;
    },

    async saveScore(orgId, companyId, runId, outcome, icpVersion) {
      const { error } = await db()
        .from("scores")
        .upsert({ org_id: orgId, company_id: companyId, run_id: runId, ...scoreColumnsFor(outcome, icpVersion), created_at: new Date().toISOString() }, { onConflict: "company_id" });
      if (error) fail("saveScore", error);
    },

    async applyResolution(orgId, companyId, chosenId, rejectedIds) {
      const { data, error } = await db().rpc("apply_conflict_resolution", { p_org_id: orgId, p_company_id: companyId, p_chosen: chosenId, p_rejected: rejectedIds });
      if (error) fail("applyResolution", error);
      return (data as number | null) ?? 0;
    },

    async setResolvedRunStatus(orgId, runId, status, message) {
      const { data, error } = await db().from("research_runs").update({ status, message: message.slice(0, 300) }).eq("org_id", orgId).eq("id", runId).eq("status", "NEEDS_RESOLUTION").select("id");
      if (error) fail("setResolvedRunStatus", error);
      return (data ?? []).length > 0;
    },
  };
}

const OFFER_COLUMNS = "id, icp_version, kind, content, status, created_by, created_at, updated_at";

const offerRowOf = (r: Record<string, unknown>): OfferRow => ({
  id: r.id as string,
  icp_version: r.icp_version as number,
  kind: r.kind as OfferKind,
  content: r.content as OfferContent,
  status: r.status as OfferRow["status"],
  created_by: (r.created_by as string | null) ?? null,
  created_at: r.created_at as string,
  updated_at: r.updated_at as string,
});

/**
 * Milestone 4d: offers and selections. Users only READ these tables; every write is made with the SERVICE role scoped by the verified
 * organization id. Replacing offers is one SQL function (atomic): `replace_offers` (migration `20261129010000_be_m4d_offers.sql`).
 */
function createM4dMethods(): M4dStore {
  const db = serviceClient;
  return {
    async listOffers(orgId) {
      const { data, error } = await db().from("offers").select(OFFER_COLUMNS).eq("org_id", orgId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(300);
      if (error) fail("listOffers", error);
      return (data ?? []).map(offerRowOf).reverse(); // newest 300, returned oldest first
    },
    async getOffer(orgId, offerId) {
      const { data, error } = await db().from("offers").select(OFFER_COLUMNS).eq("org_id", orgId).eq("id", offerId).maybeSingle();
      if (error) fail("getOffer", error);
      return data ? offerRowOf(data) : null;
    },
    async replaceOffers(orgId, icpVersion, kinds, contents, createdBy) {
      const { error } = await db().rpc("replace_offers", { p_org_id: orgId, p_icp_version: icpVersion, p_kinds: kinds, p_rows: contents, p_created_by: createdBy });
      if (error) fail("replaceOffers", error);
      const { data, error: e2 } = await db().from("offers").select(OFFER_COLUMNS).eq("org_id", orgId).eq("icp_version", icpVersion).in("kind", kinds);
      if (e2) fail("replaceOffers.read", e2);
      return (data ?? []).map(offerRowOf);
    },
    async updateOffer(orgId, offerId, content) {
      const { data, error } = await db().from("offers").update({ content, status: "EDITED", updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", offerId).select(OFFER_COLUMNS).maybeSingle();
      if (error) fail("updateOffer", error);
      return data ? offerRowOf(data) : null;
    },
    async insertSelections(orgId, sels, selectedAt) {
      // ONE insert statement with ONE time for every row (the column default is per row): that marks them as one selection.
      const { error } = await db().from("offer_selections").insert(sels.map((sel) => ({ org_id: orgId, icp_version: sel.icpVersion, offer_id: sel.offerId, offer_kind: sel.offerKind, selected_by: sel.selectedBy, selected_at: selectedAt })));
      if (error) fail("insertSelections", error);
    },
    async listSelections(orgId, icpVersion): Promise<OfferSelectionRow[]> {
      const { data, error } = await db().from("offer_selections").select("id, icp_version, offer_id, offer_kind, selected_by, selected_at").eq("org_id", orgId).eq("icp_version", icpVersion).order("selected_at", { ascending: false }).limit(200);
      if (error) fail("listSelections", error);
      return (data ?? []).map((r) => ({ id: r.id as string, icp_version: r.icp_version as number, offer_id: r.offer_id as string, offer_kind: r.offer_kind as OfferKind, selected_by: (r.selected_by as string | null) ?? null, selected_at: r.selected_at as string }));
    },
  };
}

const DISCOVERY_RUN_COLUMNS = "id, icp_version, offer_id, status, queries, signals, counts, message, created_at, confirmed_at";
// Map to Candidate explicitly below. Selecting the row also works before the optional score column is migrated.
const CANDIDATE_COLUMNS = "*";

const discoveryRunOf = (r: Record<string, unknown>): DiscoveryRun => ({
  id: r.id as string,
  icp_version: r.icp_version as number,
  offer_id: r.offer_id as string,
  status: r.status as DiscoveryRun["status"],
  queries: (r.queries ?? []) as DiscoveryRun["queries"],
  signals: (r.signals ?? []) as IcpSignal[],
  counts: r.counts as DiscoveryCounts,
  message: (r.message as string | null) ?? null,
  created_at: r.created_at as string,
  confirmed_at: (r.confirmed_at as string | null) ?? null,
});

const candidateOf = (r: Record<string, unknown>): Candidate => ({
  id: r.id as string,
  run_id: r.run_id as string,
  rank: r.rank as number,
  name: r.name as string,
  domain: r.domain as string,
  country: (r.country as string | null) ?? null,
  source_url: r.source_url as string,
  quote: r.quote as string,
  fit: r.fit as Candidate["fit"],
  fit_score: Number(r.fit_score),
  ...(typeof r.lya_qualification_score === "number" ? { lya_qualification_score: r.lya_qualification_score } : {}),
  lya_evidence_comparison: LyaEvidenceComparison.safeParse(r.lya_evidence_comparison).data,
  matched_count: r.matched_count as number,
  checked_count: r.checked_count as number,
  removed: r.removed as boolean,
  gate_result: (r.gate_result as Candidate["gate_result"]) ?? null,
  company_id: (r.company_id as string | null) ?? null,
  research_started: r.research_started as boolean,
});

/**
 * Milestone 4b: discovery runs and candidates. Users only READ these tables; every write is made with the SERVICE role scoped by the
 * verified organization id (migration `20261201010000_be_m4b_discovery.sql`).
 */
/**
 * CR-008: public mentions and the company's own social links. Users only READ these tables; every write is made with the SERVICE role
 * scoped by the verified organization id (ERR-CO-025). SQL in `20261202010000_be_cr008_mentions.sql`.
 */
function createMentionsMethods(): MentionsStore {
  const db = serviceClient;
  return {
    async replaceMentions(orgId, companyId, runId, data) {
      // The run must belong to this organization and company (rows carry all three ids; a forged run id is refused here).
      const run = await db().from("research_runs").select("id").eq("org_id", orgId).eq("company_id", companyId).eq("id", runId).maybeSingle();
      if (run.error) fail("replaceMentions.run", run.error);
      if (!run.data) throw new Error("run does not belong to this organization and company");
      // Rows are insert-only (the SEC grants give the server role no DELETE): a run's mentions are saved ONCE. A second save for the same run keeps the first one.
      const have = await db().from("company_mentions").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("run_id", runId);
      if (have.error) fail("replaceMentions.existing", have.error);
      const haveLinks = await db().from("company_social_links").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("run_id", runId);
      if (haveLinks.error) fail("replaceMentions.existingLinks", haveLinks.error);
      if ((have.count ?? 0) > 0 || (haveLinks.count ?? 0) > 0) return;
      if (data.mentions.length > 0) {
        const rows = data.mentions.map((m, i) => ({ org_id: orgId, company_id: companyId, run_id: runId, platform: m.platform, source_url: m.source_url, title: m.title, snippet: m.snippet, retrieved_at: m.retrieved_at, rank: i }));
        const ins = await db().from("company_mentions").insert(rows);
        if (ins.error) fail("replaceMentions.insertMentions", ins.error);
      }
      if (data.social_links.length > 0) {
        const rows = data.social_links.map((l) => ({ org_id: orgId, company_id: companyId, run_id: runId, platform: l.platform, url: l.url, found_on: l.found_on }));
        const ins = await db().from("company_social_links").insert(rows);
        if (ins.error) fail("replaceMentions.insertLinks", ins.error);
      }
    },

    async loadMentions(orgId, companyId) {
      const latest = await db().from("research_runs").select("id").eq("org_id", orgId).eq("company_id", companyId).not("status", "in", `(${ACTIVE.join(",")})`).order("created_at", { ascending: false }).limit(1);
      if (latest.error) fail("loadMentions.run", latest.error);
      const runId = (latest.data?.[0]?.id as string | undefined) ?? null;
      if (!runId) return { runId: null, links: [], mentions: [], stepCode: null };
      const [m, l, step] = await Promise.all([
        db().from("company_mentions").select("id, company_id, run_id, platform, source_url, title, snippet, retrieved_at, rank").eq("org_id", orgId).eq("run_id", runId).order("rank", { ascending: true }).limit(50),
        db().from("company_social_links").select("platform, url, found_on").eq("org_id", orgId).eq("run_id", runId).limit(50),
        db().from("run_log_entries").select("details").eq("org_id", orgId).eq("run_id", runId).eq("event", "mentions").order("id", { ascending: false }).limit(1),
      ]);
      if (m.error) fail("loadMentions.mentions", m.error);
      if (l.error) fail("loadMentions.links", l.error);
      if (step.error) fail("loadMentions.step", step.error);
      const details = step.data?.[0]?.details as Record<string, unknown> | undefined;
      return {
        runId,
        links: (l.data ?? []) as MentionsSnapshot["links"],
        mentions: (m.data ?? []) as MentionsSnapshot["mentions"],
        stepCode: typeof details?.code === "string" ? details.code : null,
      };
    },
  };
}

function createM4bMethods(): M4bStore {
  const db = serviceClient;
  return {
    async insertDiscoveryRun(orgId, run) {
      const { data, error } = await db().from("discovery_runs").insert({ org_id: orgId, icp_version: run.icpVersion, offer_id: run.offerId, created_by: run.createdBy, signals: run.signals, status: "SEARCHING" }).select(DISCOVERY_RUN_COLUMNS).single();
      if (error) fail("insertDiscoveryRun", error);
      return discoveryRunOf(data as Record<string, unknown>);
    },
    async getLatestDiscoveryRun(orgId) {
      const { data, error } = await db().from("discovery_runs").select(DISCOVERY_RUN_COLUMNS).eq("org_id", orgId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      if (error) fail("getLatestDiscoveryRun", error);
      return data ? discoveryRunOf(data) : null;
    },
    async getDiscoveryRun(orgId, runId) {
      const { data, error } = await db().from("discovery_runs").select(DISCOVERY_RUN_COLUMNS).eq("org_id", orgId).eq("id", runId).maybeSingle();
      if (error) fail("getDiscoveryRun", error);
      return data ? discoveryRunOf(data) : null;
    },
    async finishDiscoveryRun(orgId, runId, f) {
      // Candidates first (the run is still SEARCHING, so nothing shows them yet), then the guarded status change; if that loses a race the candidates are removed again.
      if (f.candidates.length > 0) {
        const rows = f.candidates.map((c) => ({ run_id: runId, org_id: orgId, rank: c.rank, name: c.name, domain: c.domain, country: c.country, source_url: c.source_url, quote: c.quote, fit: c.fit, fit_score: c.fit_score, matched_count: c.matched_count, checked_count: c.checked_count }));
        const { error } = await db().from("discovery_candidates").insert(rows);
        if (error) fail("finishDiscoveryRun.candidates", error);
      }
      // CR-012 (P-45): `finished_at` dates the end of the search. Until the owner applies `20261208010200_be_cr012_discovery_finished_at.sql`
      // the column does not exist; the run is then finished without it (older runs are dated by `created_at`).
      const finish = (withEnd: boolean) =>
        db().from("discovery_runs").update({ status: f.status, queries: f.queries, counts: f.counts, message: f.message, ...(withEnd ? { finished_at: new Date().toISOString() } : {}) }).eq("org_id", orgId).eq("id", runId).eq("status", "SEARCHING").select("id");
      let { data, error } = await finish(true);
      if (error && (error.code === "PGRST204" || error.code === "42703")) ({ data, error } = await finish(false));
      if (error) fail("finishDiscoveryRun", error);
      if ((data ?? []).length > 0) return true;
      await db().from("discovery_candidates").delete().eq("org_id", orgId).eq("run_id", runId);
      return false;
    },
    async listCandidates(orgId, runId) {
      const { data, error } = await db().from("discovery_candidates").select(CANDIDATE_COLUMNS).eq("org_id", orgId).eq("run_id", runId).order("rank", { ascending: true }).limit(100);
      if (error) fail("listCandidates", error);
      return (data ?? []).map(candidateOf);
    },
    async setCandidateRemoved(orgId, runId, candidateId, removed) {
      const run = await db().from("discovery_runs").select("status").eq("org_id", orgId).eq("id", runId).maybeSingle();
      if (run.error) fail("setCandidateRemoved.run", run.error);
      if (!run.data || run.data.status !== "SHORTLISTED") return null;
      const { data, error } = await db().from("discovery_candidates").update({ removed }).eq("org_id", orgId).eq("run_id", runId).eq("id", candidateId).select(CANDIDATE_COLUMNS).maybeSingle();
      if (error) fail("setCandidateRemoved", error);
      return data ? candidateOf(data) : null;
    },
    async updateCandidateFit(orgId, runId, candidateId, fit, removed) {
      const run = await db().from("discovery_runs").select("status").eq("org_id", orgId).eq("id", runId).maybeSingle();
      if (run.error) fail("updateCandidateFit.run", run.error);
      if (!run.data || run.data.status !== "SHORTLISTED") return null;
      const { data, error } = await db().from("discovery_candidates").update({ fit, removed }).eq("org_id", orgId).eq("run_id", runId).eq("id", candidateId).select(CANDIDATE_COLUMNS).maybeSingle();
      if (error) fail("updateCandidateFit", error);
      return data ? candidateOf(data) : null;
    },
    async saveLeadQualificationScore(orgId, runId, candidateId, score) {
      const { error } = await db().from("discovery_candidates").update({ lya_qualification_score: score })
        .eq("org_id", orgId).eq("run_id", runId).eq("id", candidateId).is("lya_qualification_score", null);
      if (error) fail("saveLeadQualificationScore", error);
    },
    async saveLyaEvidenceComparison(orgId, runId, candidateId, result) {
      const { error } = await db().from("discovery_candidates").update({ lya_evidence_comparison: result })
        .eq("org_id", orgId).eq("run_id", runId).eq("id", candidateId).is("lya_evidence_comparison", null);
      if (error) fail("saveLyaEvidenceComparison", error);
    },
    async claimDiscoveryConfirm(orgId, runId) {
      const { data, error } = await db().from("discovery_runs").update({ status: "CONFIRMED", confirmed_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", runId).eq("status", "SHORTLISTED").select("id");
      if (error) fail("claimDiscoveryConfirm", error);
      return (data ?? []).length > 0;
    },
    async recordCandidateOutcome(orgId, candidateId, o) {
      const { error } = await db().from("discovery_candidates").update({ gate_result: o.gateResult, company_id: o.companyId, research_started: o.researchStarted }).eq("org_id", orgId).eq("id", candidateId);
      if (error) fail("recordCandidateOutcome", error);
    },
  };
}

function toImportSummary(r: { id: string; file_name: string | null; status: string; counts: unknown; attested_at: string; created_at: string }): ImportSummary {
  const counts = ImportCounts.safeParse(r.counts);
  return {
    id: r.id,
    file_name: r.file_name,
    status: r.status as ImportSummary["status"],
    counts: counts.success ? counts.data : { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 },
    attested_at: r.attested_at,
    created_at: r.created_at,
  };
}

export function createStore(): Store {
  return {
    async findOwnMembership(userId): Promise<MembershipInfo | null> {
      // Service client on purpose: an INVITED member has no active membership, so RLS (private.current_org_id())
      // would hide their own row and the invitation could never be accepted. `userId` always comes from the
      // verified session (deps.currentUser), never from a request body, so this reads only the caller's own row.
      const db = serviceClient();
      const { data, error } = await db
        .from("memberships")
        .select("org_id, roles, status, organizations(name)")
        .eq("user_id", userId)
        .neq("status", "removed")
        .maybeSingle();
      if (error) fail("findOwnMembership", error);
      if (!data) return null;
      const org = data.organizations as unknown as { name: string } | { name: string }[] | null;
      const orgName = Array.isArray(org) ? org[0]?.name : org?.name;
      return { orgId: data.org_id, orgName: orgName ?? "", roles: data.roles as Role[], status: data.status as "active" | "invited" };
    },

    async activateMembership(orgId, userId) {
      const { error } = await serviceClient()
        .from("memberships")
        .update({ status: "active" })
        .eq("org_id", orgId)
        .eq("user_id", userId)
        .eq("status", "invited");
      if (error) fail("activateMembership", error);
    },

    async createOrganization(userId, name, websiteUrl) {
      const db = serviceClient();
      const { data: existing, error: e0 } = await db.from("memberships").select("org_id").eq("user_id", userId).neq("status", "removed").maybeSingle();
      if (e0) fail("createOrganization.check", e0);
      if (existing) return "exists";
      const { data: org, error: e1 } = await db.from("organizations").insert({ name, ...(websiteUrl ? { website_url: websiteUrl } : {}) }).select("id").single();
      if (e1 || !org) fail("createOrganization.org", e1);
      const { error: e2 } = await db.from("memberships").insert({ org_id: org.id, user_id: userId, roles: ["admin"], status: "active" });
      if (e2) {
        await db.from("organizations").delete().eq("id", org.id); // no half-created organization
        if (e2.code === UNIQUE_VIOLATION) return "exists";
        fail("createOrganization.membership", e2);
      }
      return { orgId: org.id as string };
    },

    async getOrgWebsite(orgId) {
      const { data, error } = await (await userClient()).from("organizations").select("website_url").eq("id", orgId).maybeSingle();
      if (error) fail("getOrgWebsite", error);
      return (data?.website_url as string | null | undefined) ?? null;
    },

    async setOrgWebsite(orgId, websiteUrl) {
      const { error } = await serviceClient().from("organizations").update({ website_url: websiteUrl }).eq("id", orgId);
      if (error) fail("setOrgWebsite", error);
    },

    async listCompanyRenames(orgId, sinceIso) {
      const { data, error } = await serviceClient()
        .from("audit_events")
        .select("target_id, at")
        .eq("org_id", orgId)
        .eq("action", "COMPANY_RENAMED")
        .gte("at", sinceIso)
        .order("at", { ascending: false })
        .limit(1000);
      if (error) fail("listCompanyRenames", error);
      return (data ?? []).flatMap((r) => (typeof r.target_id === "string" ? [{ company_id: r.target_id as string, at: String(r.at) }] : []));
    },

    async countAuditEvents(orgId, action, sinceIso) {
      const { count, error } = await serviceClient()
        .from("audit_events")
        .select("id", { count: "exact", head: true })
        .eq("org_id", orgId)
        .eq("action", action)
        .gte("at", sinceIso);
      if (error) fail("countAuditEvents", error);
      return count ?? 0;
    },

    async listMembers(orgId): Promise<MemberRow[]> {
      const { data, error } = await (await userClient())
        .from("memberships")
        .select("user_id, roles, status")
        .eq("org_id", orgId)
        .neq("status", "removed")
        .order("created_at", { ascending: true });
      if (error) fail("listMembers", error);
      return (data ?? []) as MemberRow[];
    },

    async emailsFor(userIds) {
      const db = serviceClient();
      const out: Record<string, string> = {};
      await Promise.all(
        userIds.map(async (id) => {
          const { data } = await db.auth.admin.getUserById(id);
          if (data?.user?.email) out[id] = data.user.email;
        }),
      );
      return out;
    },

    async existsInAnyOrg(userId) {
      const { data, error } = await serviceClient().from("memberships").select("org_id").eq("user_id", userId).neq("status", "removed").limit(1);
      if (error) fail("existsInAnyOrg", error);
      return (data ?? []).length > 0;
    },

    async inviteMember(orgId, email, roles) {
      const db = serviceClient();
      let userId: string | undefined;
      const invited = await db.auth.admin.inviteUserByEmail(email); // Supabase Auth built-in email (D-10, dev only)
      if (invited.data?.user) {
        userId = invited.data.user.id;
      } else if (invited.error && (invited.error.code === "email_exists" || invited.error.status === 422)) {
        userId = await findUserIdByEmail(db, email);
      } else {
        console.error("Invitation failed:", invited.error?.code ?? "unknown");
        throw new ApiError("INTERNAL", "The invitation could not be sent. Please try again.");
      }
      if (!userId) throw new ApiError("INTERNAL", "The invitation could not be sent. Please try again.");

      const { data: current, error: e1 } = await db.from("memberships").select("org_id").eq("user_id", userId).neq("status", "removed").limit(1);
      if (e1) fail("inviteMember.check", e1);
      if ((current ?? []).length > 0) return "taken";

      const { error: e2 } = await db
        .from("memberships")
        .upsert({ org_id: orgId, user_id: userId, roles, status: "invited" }, { onConflict: "org_id,user_id" });
      if (e2) {
        if (e2.code === UNIQUE_VIOLATION) return "taken";
        fail("inviteMember.insert", e2);
      }
      return { userId };
    },

    async updateRoles(orgId, userId, roles) {
      const { error } = await (await userClient()).from("memberships").update({ roles }).eq("org_id", orgId).eq("user_id", userId).neq("status", "removed");
      if (error) fail("updateRoles", error);
    },

    async removeMember(orgId, userId) {
      const { error } = await (await userClient()).from("memberships").update({ status: "removed" }).eq("org_id", orgId).eq("user_id", userId);
      if (error) fail("removeMember", error);
    },

    async listIcpVersions(orgId): Promise<IcpRow[]> {
      const { data, error } = await (await userClient())
        .from("icp_versions")
        .select(ICP_COLUMNS)
        .eq("org_id", orgId)
        .order("version", { ascending: false });
      if (error) fail("listIcpVersions", error);
      return (data ?? []).map(icpRowOf);
    },

    /** Service role scoped by the verified organization id (ERR-CO-025): for a caller with no signed-in person (the companion's device token). Read only; the filter below is what keeps one organization's rows from another. */
    async listIcpVersionsForServer(orgId): Promise<IcpRow[]> {
      const { data, error } = await serviceClient()
        .from("icp_versions")
        .select(ICP_COLUMNS)
        .eq("org_id", orgId)
        .order("version", { ascending: false });
      if (error) fail("listIcpVersionsForServer", error);
      return (data ?? []).map(icpRowOf);
    },

    /** Service role scoped by the verified organization id (ERR-CO-025): the new CR-007 columns are written by the server only. */
    async insertIcpVersion(orgId, version, criteria, createdBy, extra?: IcpInsertExtra): Promise<InsertIcpResult> {
      const { data, error } = await serviceClient()
        .from("icp_versions")
        .insert({
          org_id: orgId,
          version,
          criteria,
          freshness_months: criteria.freshness_months,
          created_by: createdBy,
          source: extra?.source ?? "manual",
          evidence: extra?.evidence ?? [],
          profile: extra?.profile ?? null,
          analysis: extra?.analysis ?? null,
          complete: extra?.complete ?? true,
        })
        .select(ICP_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "version_taken" };
        fail("insertIcpVersion", error);
      }
      return { ok: true, row: icpRowOf(data) };
    },

    ...createM2Methods(),
    ...createM3Methods(),
    ...createM4Methods(),
    ...createM4dMethods(),
    ...createM4bMethods(),
    ...createOutreachQualificationMethods(serviceClient),
    ...createMentionsMethods(),
    ...createDashboardMethods({ userDb: userClient, fail, fetchAll }),
    ...createSupabaseNotificationsMethods({ db: serviceClient, fail, fetchAll }), // CR-012 bell: service role, filtered by organization and user
    ...createHeldListMethods(userClient, fail), // CR-012 decision 15: who placed each open hold
    ...createInsightsMethods({ userClient, fetchAll }), // CR-012 AI box (insights-store.ts)
    ...createDraftMethods({ db: serviceClient, fail }), // M5 drafts (draft-store.ts): service role, every query filtered by the verified organization id
    ...createPersonaMethods({ db: serviceClient, fail }), // CR-014 persona scores (persona-store.ts): service role, filtered by the verified organization id
    ...createOutreachMethods({ db: serviceClient, fail, fetchAll }), // CR-015 outreach messages (outreach-store.ts): service role, filtered by the verified organization id
    ...createCampaignMethods({ db: serviceClient, fail, fetchAll }), // CR-015 phase C campaigns (campaign-store.ts): service role, filtered by the verified organization id
    ...createLinkedinMethods({ db: serviceClient, fail, fetchAll }), // CR-016 phase E1 LinkedIn companion (linkedin-store.ts): service role, filtered by the verified organization id
    ...createReplyMethods({ db: serviceClient, fail, fetchAll }), // CR-018 phases F3/F4 replies (reply-store.ts): service role, filtered by the verified organization id
    ...createUsageMethods({ db: serviceClient, fail }), // Milestone 6 caps and usage (usage-store.ts): service role, filtered by the verified organization id
    ...createOrgCancelMethods({ db: serviceClient, fail }), // Milestone 6 cancellation (org-cancel-store.ts): service role, filtered by the verified organization id
    ...createPrivacyMethods({ db: serviceClient, fail }), // Milestone 6 privacy, erase and retention (privacy-store.ts): service role, filtered by the verified organization id
    ...createAuditReadMethods({ db: serviceClient, fail }), // Milestone 6 audit read (audit-read-store.ts): service role, select only, filtered by the verified organization id
    ...createAutopilotMethods({ db: serviceClient, fail, fetchAll }), // CR-018 phase F1 Autopilot (autopilot-store.ts): service role, filtered by the verified organization id

    async audit(event: AuditEvent) {
      try {
        const { error } = await serviceClient().from("audit_events").insert({
          org_id: event.orgId,
          actor: event.actor,
          action: event.action,
          target_type: event.targetType ?? null,
          target_id: event.targetId ?? null,
          details: event.details ?? {},
        });
        if (error) console.error("Audit write failed:", error.code ?? "unknown");
      } catch {
        console.error("Audit write failed");
      }
    },
  };
}

/** The admin API has no lookup by email; page through users (development scale; replace with a SQL helper before pilot). */
async function findUserIdByEmail(db: SupabaseClient, email: string): Promise<string | undefined> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data) return undefined;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 200) return undefined;
  }
  return undefined;
}

export function realDeps(): Deps {
  return {
    store: createStore(),
    async currentUser(): Promise<AuthUser | null> {
      const { data, error } = await (await userClient()).auth.getUser(); // validates the JWT with Supabase Auth
      if (error || !data.user) return null;
      return { id: data.user.id, email: data.user.email ?? "" };
    },
  };
}
