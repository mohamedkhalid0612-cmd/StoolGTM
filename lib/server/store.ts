/**
 * Data access port used by the guard and services. The Supabase implementation is in supabase-store.ts;
 * unit tests use an in-memory fake. Every method that takes `orgId` must filter by it (NFR-SEC-1).
 */
import type { IcpEvidence, IcpInput, IcpSource, Role } from "@/lib/contracts";
import type { IcpRow } from "@/lib/domain/icp";

export interface AuthUser {
  id: string;
  email: string;
}

export interface MembershipInfo {
  orgId: string;
  orgName: string;
  roles: Role[];
  status: "active" | "invited";
}

export interface MemberRow {
  user_id: string;
  roles: Role[];
  status: "active" | "invited" | "removed";
}

export interface AuditEvent {
  orgId: string | null;
  actor: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

export type InsertIcpResult = { ok: true; row: IcpRow } | { ok: false; reason: "version_taken" };

export interface Store {
  /** The user's OWN membership that is not removed, including `invited` (service role scoped to the verified user id: RLS hides invited rows). Null: no organization. */
  findOwnMembership(userId: string): Promise<MembershipInfo | null>;
  /** Invited -> active on first sign-in (service role: the user cannot yet pass RLS). */
  activateMembership(orgId: string, userId: string): Promise<void>;
  /** Service role: creates the organization and the first admin membership. "exists": user already has an organization. */
  createOrganization(userId: string, name: string, websiteUrl?: string): Promise<{ orgId: string } | "exists">;
  /** The organization's saved website (CR-003), or null. Reads through the user session (RLS applies). */
  getOrgWebsite(orgId: string): Promise<string | null>;
  /** Service role: saves the website the ICP was created from. */
  setOrgWebsite(orgId: string, websiteUrl: string): Promise<void>;
  /** Service role: number of audit events with this action for the organization since the given time (generation cap). */
  countAuditEvents(orgId: string, action: string, sinceIso: string): Promise<number>;
  /** Members of one organization that are not removed (user session, RLS applies). */
  listMembers(orgId: string): Promise<MemberRow[]>;
  /** Email addresses by user id (service role: auth.users is not readable by users). */
  emailsFor(userIds: string[]): Promise<Record<string, string>>;
  /** Service role: does this user have a non-removed membership in ANY organization? Used only to detect cross-org access. */
  existsInAnyOrg(userId: string): Promise<boolean>;
  /** Service role: sends the Supabase Auth invitation and stores an `invited` membership. "taken": already in an organization. */
  inviteMember(orgId: string, email: string, roles: Role[]): Promise<{ userId: string } | "taken">;
  updateRoles(orgId: string, userId: string, roles: Role[]): Promise<void>;
  removeMember(orgId: string, userId: string): Promise<void>;
  listIcpVersions(orgId: string): Promise<IcpRow[]>;
  insertIcpVersion(orgId: string, version: number, criteria: IcpInput, createdBy: string, extra?: { source: IcpSource; evidence: IcpEvidence[] }): Promise<InsertIcpResult>;
  /** Insert-only audit log (service role so denials are recorded even when RLS would block the user). Never throws. */
  audit(event: AuditEvent): Promise<void>;
}
