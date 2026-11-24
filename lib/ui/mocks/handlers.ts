/** msw handlers that follow the route table in lib/contracts/org.ts. Used by the dev mock mode and by tests. */
import { http, HttpResponse } from "msw";
import { CreateOrgInput, InviteInput, UpdateRolesInput } from "@/lib/contracts/org";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { IcpInput } from "@/lib/contracts/icp";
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
        criteria: { industries: ["Logistics", "Retail"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion" as const], exclusions: ["Gambling", "Tobacco"], freshness_months: 12 },
        source: "website" as const,
        evidence: [
          { field: "industries" as const, basis: "stated" as const, snippet: "We help growing logistics and retail companies win more customers online.", source_url: "https://brightpath.example/" },
          { field: "countries" as const, basis: "stated" as const, snippet: "serving companies across the UK and Ireland", source_url: "https://brightpath.example/about" },
          { field: "employees" as const, basis: "stated" as const, snippet: "small and mid-sized businesses with 20 to 250 employees", source_url: "https://brightpath.example/services" },
          { field: "signals" as const, basis: "inferred" as const, note: "Growing companies need more marketing, so expansion is a good sign." },
          { field: "exclusions" as const, basis: "stated" as const, snippet: "We do not work with gambling or tobacco companies.", source_url: "https://brightpath.example/clients" },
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
  ];
}
