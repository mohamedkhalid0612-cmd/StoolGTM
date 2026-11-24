/** In-memory Store for offline unit tests (no network, no Supabase). Test support only; never imported by app code. */
import type { IcpEvidence, IcpInput, IcpSource, Role } from "@/lib/contracts";
import type { IcpRow } from "@/lib/domain/icp";
import type { AuditEvent, AuthUser, InsertIcpResult, MemberRow, MembershipInfo, Store } from "./store";
import type { Deps } from "./deps";

interface Mem extends MemberRow {
  org_id: string;
}

export class FakeStore implements Store {
  orgs = new Map<string, string>();
  members: Mem[] = [];
  emails = new Map<string, string>();
  icps: (IcpRow & { org_id: string })[] = [];
  audits: AuditEvent[] = [];
  /** Simulates a concurrent save that grabs the next version number. */
  stealNextVersions = 0;
  private seq = 0;

  id(prefix: string): string {
    this.seq += 1;
    return `${prefix.padEnd(8, "0").slice(0, 8)}-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  addOrg(id: string, name: string) {
    this.orgs.set(id, name);
  }

  addMember(orgId: string, userId: string, roles: Role[], status: Mem["status"] = "active", email = `${userId}@example.test`) {
    this.members.push({ org_id: orgId, user_id: userId, roles, status });
    this.emails.set(userId, email);
  }

  async findOwnMembership(userId: string): Promise<MembershipInfo | null> {
    const m = this.members.find((x) => x.user_id === userId && x.status !== "removed");
    if (!m) return null;
    return { orgId: m.org_id, orgName: this.orgs.get(m.org_id) ?? "", roles: m.roles, status: m.status as "active" | "invited" };
  }
  async activateMembership(orgId: string, userId: string) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId);
    if (m) m.status = "active";
  }
  websites = new Map<string, string>();
  async createOrganization(userId: string, name: string, websiteUrl?: string) {
    if (this.members.some((x) => x.user_id === userId && x.status !== "removed")) return "exists" as const;
    const orgId = this.id("0a0a0a0a");
    this.orgs.set(orgId, name);
    if (websiteUrl) this.websites.set(orgId, websiteUrl);
    this.members.push({ org_id: orgId, user_id: userId, roles: ["admin"], status: "active" });
    return { orgId };
  }
  async getOrgWebsite(orgId: string) {
    return this.websites.get(orgId) ?? null;
  }
  async setOrgWebsite(orgId: string, websiteUrl: string) {
    this.websites.set(orgId, websiteUrl);
  }
  async countAuditEvents(orgId: string, action: string, sinceIso: string) {
    return this.audits.filter((a) => a.orgId === orgId && a.action === action && new Date(sinceIso).getTime() <= Date.now()).length;
  }
  async listMembers(orgId: string): Promise<MemberRow[]> {
    return this.members.filter((m) => m.org_id === orgId && m.status !== "removed").map(({ user_id, roles, status }) => ({ user_id, roles, status }));
  }
  async emailsFor(userIds: string[]) {
    return Object.fromEntries(userIds.filter((u) => this.emails.has(u)).map((u) => [u, this.emails.get(u)!]));
  }
  async existsInAnyOrg(userId: string) {
    return this.members.some((m) => m.user_id === userId && m.status !== "removed");
  }
  async inviteMember(orgId: string, email: string, roles: Role[]) {
    const existing = [...this.emails.entries()].find(([, e]) => e === email)?.[0];
    if (existing && this.members.some((m) => m.user_id === existing && m.status !== "removed")) return "taken" as const;
    const userId = existing ?? this.id("0b0b0b0b");
    this.emails.set(userId, email);
    this.members = this.members.filter((m) => !(m.org_id === orgId && m.user_id === userId));
    this.members.push({ org_id: orgId, user_id: userId, roles, status: "invited" });
    return { userId };
  }
  async updateRoles(orgId: string, userId: string, roles: Role[]) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId && x.status !== "removed");
    if (m) m.roles = roles;
  }
  async removeMember(orgId: string, userId: string) {
    const m = this.members.find((x) => x.org_id === orgId && x.user_id === userId);
    if (m) m.status = "removed";
  }
  async listIcpVersions(orgId: string): Promise<IcpRow[]> {
    return this.icps.filter((r) => r.org_id === orgId);
  }
  async insertIcpVersion(orgId: string, version: number, criteria: IcpInput, createdBy: string, extra?: { source: IcpSource; evidence: IcpEvidence[] }): Promise<InsertIcpResult> {
    if (this.stealNextVersions > 0) {
      this.stealNextVersions -= 1;
      this.icps.push({ org_id: orgId, id: this.id("0c0c0c0c"), version, criteria, source: "manual", evidence: [], created_by: "other", created_at: new Date().toISOString() });
    }
    if (this.icps.some((r) => r.org_id === orgId && r.version === version)) return { ok: false, reason: "version_taken" };
    const row = { org_id: orgId, id: this.id("0c0c0c0c"), version, criteria, source: extra?.source ?? "manual", evidence: extra?.evidence ?? [], created_by: createdBy, created_at: new Date().toISOString() };
    this.icps.push(row);
    return { ok: true, row };
  }
  async audit(event: AuditEvent) {
    this.audits.push(event);
  }
}

export function fakeDeps(store: FakeStore, user: AuthUser | null): Deps {
  return { store, currentUser: async () => user };
}
