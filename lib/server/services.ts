/**
 * Business operations behind the M1 routes. Route handlers stay thin: guard -> validate -> one service call.
 * Every function takes the SessionContext from the guard; the organization id is never read from input.
 */
import type { CreateOrgInput, IcpInput, IcpVersion, InviteInput, Member, MeResponse, Role } from "@/lib/contracts";
import { nextIcpVersion, toIcpState, toVersion } from "@/lib/domain/icp";
import { normalizeRoles, wouldLeaveNoAdmin } from "@/lib/domain/roles";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function me(ctx: SessionContext): MeResponse {
  return { user: { id: ctx.user.id, email: ctx.user.email }, org: ctx.org, roles: ctx.roles };
}

/** POST /api/org: first sign-in creates the organization; the caller becomes its admin (FR-ORG-1). */
export async function createOrganization(user: { id: string; email: string }, input: CreateOrgInput): Promise<MeResponse> {
  const { store } = await getDeps();
  if (await store.findOwnMembership(user.id)) throw new ApiError("CONFLICT", "You already belong to an organization.");
  const created = await store.createOrganization(user.id, input.name);
  if (created === "exists") throw new ApiError("CONFLICT", "You already belong to an organization.");
  await store.audit({ orgId: created.orgId, actor: user.id, action: "ORG_CREATED", targetType: "organization", targetId: created.orgId });
  return { user: { id: user.id, email: user.email }, org: { id: created.orgId, name: input.name }, roles: ["admin"] };
}

export async function listMembers(ctx: SessionContext): Promise<{ members: Member[] }> {
  const { store } = await getDeps();
  const rows = await store.listMembers(ctx.org.id);
  const emails = await store.emailsFor(rows.map((r) => r.user_id));
  return {
    members: rows
      .filter((r) => r.status !== "removed")
      .map((r) => ({ user_id: r.user_id, email: emails[r.user_id] ?? "", roles: normalizeRoles(r.roles), status: r.status })),
  };
}

export async function inviteMember(ctx: SessionContext, input: InviteInput): Promise<Member> {
  const { store } = await getDeps();
  const roles = normalizeRoles(input.roles);
  const result = await store.inviteMember(ctx.org.id, input.email, roles);
  if (result === "taken") throw new ApiError("CONFLICT", "This person already belongs to an organization.");
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: "MEMBER_INVITED",
    targetType: "membership",
    targetId: result.userId,
    details: { roles },
  });
  return { user_id: result.userId, email: input.email, roles, status: "invited" };
}

/** Resolves a target member inside the caller's organization; anything else is 404 (and cross-org is audited). */
async function findTarget(ctx: SessionContext, userId: string) {
  const { store } = await getDeps();
  if (!UUID.test(userId)) throw notFound();
  const members = await store.listMembers(ctx.org.id);
  const target = members.find((m) => m.user_id === userId && m.status !== "removed");
  if (!target) {
    if (await store.existsInAnyOrg(userId)) {
      await store.audit({
        orgId: ctx.org.id,
        actor: ctx.user.id,
        action: "CROSS_ORG_ACCESS_DENIED",
        targetType: "membership",
        targetId: userId,
      });
    }
    throw notFound();
  }
  return { store, members, target };
}

export async function updateRoles(ctx: SessionContext, userId: string, rolesIn: Role[]): Promise<Member> {
  const { store, members, target } = await findTarget(ctx, userId);
  const roles = normalizeRoles(rolesIn);
  if (wouldLeaveNoAdmin(members, userId, roles)) throw new ApiError("CONFLICT", "An organization must keep at least one admin.");
  await store.updateRoles(ctx.org.id, userId, roles);
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: "ROLES_CHANGED",
    targetType: "membership",
    targetId: userId,
    details: { from: target.roles, to: roles },
  });
  const emails = await store.emailsFor([userId]);
  return { user_id: userId, email: emails[userId] ?? "", roles, status: target.status === "removed" ? "active" : target.status };
}

export async function removeMember(ctx: SessionContext, userId: string): Promise<void> {
  const { store, members } = await findTarget(ctx, userId);
  if (wouldLeaveNoAdmin(members, userId, null)) throw new ApiError("CONFLICT", "An organization must keep at least one admin.");
  await store.removeMember(ctx.org.id, userId);
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "MEMBER_REMOVED", targetType: "membership", targetId: userId });
}

export async function getIcp(ctx: SessionContext) {
  const { store } = await getDeps();
  return toIcpState(await store.listIcpVersions(ctx.org.id));
}

const MAX_VERSION_RETRIES = 3;

/** Always inserts a NEW version (max + 1); a concurrent save that took the number is retried (FR-ICP-3). */
export async function saveIcp(ctx: SessionContext, criteria: IcpInput): Promise<IcpVersion> {
  const { store } = await getDeps();
  for (let attempt = 0; attempt < MAX_VERSION_RETRIES; attempt++) {
    const existing = await store.listIcpVersions(ctx.org.id);
    const version = nextIcpVersion(existing.map((r) => r.version));
    const res = await store.insertIcpVersion(ctx.org.id, version, criteria, ctx.user.id);
    if (res.ok) {
      await store.audit({
        orgId: ctx.org.id,
        actor: ctx.user.id,
        action: "ICP_SAVED",
        targetType: "icp_version",
        targetId: res.row.id,
        details: { version },
      });
      return toVersion(res.row);
    }
  }
  throw new ApiError("CONFLICT", "The ICP was changed at the same time. Please try again.");
}
