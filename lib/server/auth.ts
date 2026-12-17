/**
 * Request guard (NFR-SEC-2/3). The organization id ALWAYS comes from the session's membership,
 * never from a body, query string or path.
 *   401 UNAUTHENTICATED  no or expired session
 *   404 ORG_NOT_FOUND    signed in but no active membership (never joined, or removed: access ends at once)
 *   403 FORBIDDEN        wrong role inside the user's own organization (audited as ROLE_DENIED)
 * Another organization's resources are 404 NOT_FOUND (see services), never 403.
 */
import type { Role } from "@/lib/contracts";
import { decideAccess } from "@/lib/domain/guard";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import { assertOrgWritable, isWriteRequest } from "./read-only-guard";
import type { AuthUser } from "./store";

export interface SessionContext {
  user: AuthUser;
  org: { id: string; name: string };
  roles: Role[];
}

/** For routes that work before an organization exists (POST /api/org). */
export async function requireAuthenticated(): Promise<{ user: AuthUser }> {
  const { currentUser } = await getDeps();
  const user = await currentUser();
  if (!user) throw new ApiError("UNAUTHENTICATED", "Please sign in to continue.");
  return { user };
}

export async function requireUser(): Promise<SessionContext> {
  return resolve();
}

/** Admin counts as every role (PRD 5.2). A write by a member of a cancelled organization is refused with ORG_READ_ONLY (M6, FR-CAP-5: see `read-only-guard.ts`). */
export async function requireRole(...roles: Role[]): Promise<SessionContext> {
  return resolve(roles);
}

/**
 * Like `requireRole`, but a write is allowed while the organization is cancelled. ONLY for the routes that must still work then: the cancellation routes (cancel is idempotent, undo is the way back)
 * and the export of drafts ("reads and exports still work"). Every other route uses `requireRole` or `requireUser`.
 */
export async function requireRoleReadOnlyOk(...roles: Role[]): Promise<SessionContext> {
  return resolve(roles, true);
}

async function resolve(allowed?: readonly Role[], readOnlyOk = false): Promise<SessionContext> {
  const deps = await getDeps();
  const user = await deps.currentUser();
  if (!user) throw new ApiError("UNAUTHENTICATED", "Please sign in to continue.");

  let membership = await deps.store.findOwnMembership(user.id);
  if (membership?.status === "invited") {
    // Signing in with an invitation accepts it.
    await deps.store.activateMembership(membership.orgId, user.id);
    membership = { ...membership, status: "active" };
  }

  const decision = decideAccess({ userId: user.id, roles: membership ? membership.roles : null }, allowed);
  if (decision === "org_not_found" || !membership) throw new ApiError("ORG_NOT_FOUND", "You do not belong to an organization yet.");
  if (decision === "forbidden") {
    await deps.store.audit({
      orgId: membership.orgId,
      actor: user.id,
      action: "ROLE_DENIED",
      details: { required: allowed ?? [], held: membership.roles },
    });
    throw new ApiError("FORBIDDEN", "Your role does not allow this action.");
  }
  // The one read-only guard (M6): a write of a cancelled organization stops here, before any route code runs. Reads never pay for the lookup.
  if (!readOnlyOk && isWriteRequest()) await assertOrgWritable(deps.store, membership.orgId);
  return { user, org: { id: membership.orgId, name: membership.orgName }, roles: membership.roles };
}
