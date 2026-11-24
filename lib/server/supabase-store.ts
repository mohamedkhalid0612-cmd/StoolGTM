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
import { IcpInput, type Role } from "@/lib/contracts";
import type { IcpRow } from "@/lib/domain/icp";
import type { Deps } from "./deps";
import { ApiError } from "./errors";
import type { AuditEvent, AuthUser, InsertIcpResult, MemberRow, MembershipInfo, Store } from "./store";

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
        .gte("created_at", sinceIso);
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
