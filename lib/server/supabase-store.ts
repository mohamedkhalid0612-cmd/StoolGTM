/**
 * Supabase implementation of Store + Deps. Server only.
 * - `userClient` uses the caller's session (RLS applies): reads and writes made on behalf of the user.
 * - `serviceClient` (secret key, from process.env only) bypasses RLS and is used ONLY for: creating the
 *   organization and first membership, invitations, activating an accepted invitation, the caller's OWN
 *   membership lookup (invited rows are hidden by RLS), reading auth emails, cross-organization existence
 *   checks, and the insert-only audit log.
 */
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { IcpInput, ImportCounts, type CompanyStatus, type HoldReason, type ImportRow, type ImportSummary, type ListEntry, type Role, type RowFlag } from "@/lib/contracts";
import type { IcpRow } from "@/lib/domain/icp";
import type { Deps } from "./deps";
import { ApiError } from "./errors";
import type { AuditEvent, AuthUser, CompanyRow, ContactRow, GateSnapshot, InsertCompanyResult, InsertIcpResult, M2Store, MemberRow, MembershipInfo, NewCompany, NewListEntry, Store } from "./store";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new ApiError("INTERNAL", "Server is not configured.");
  return v;
}

async function userClient(): Promise<SupabaseClient> {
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
const OTHER_ORG_TABLE = { company: "companies", import: "import_jobs", suppression: "suppression_entries", client: "client_entries" } as const;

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
        .select("id, version, criteria, source, evidence, created_by, created_at")
        .eq("org_id", orgId)
        .order("version", { ascending: false });
      if (error) fail("listIcpVersions", error);
      return (data ?? []).map((r) => ({ ...r, criteria: IcpInput.parse(r.criteria) })) as IcpRow[];
    },

    async insertIcpVersion(orgId, version, criteria, createdBy, extra): Promise<InsertIcpResult> {
      const { data, error } = await (await userClient())
        .from("icp_versions")
        .insert({ org_id: orgId, version, criteria, freshness_months: criteria.freshness_months, created_by: createdBy, source: extra?.source ?? "manual", evidence: extra?.evidence ?? [] })
        .select("id, version, criteria, source, evidence, created_by, created_at")
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "version_taken" };
        fail("insertIcpVersion", error);
      }
      return { ok: true, row: { ...data, criteria: IcpInput.parse(data.criteria) } as IcpRow };
    },

    ...createM2Methods(),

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
