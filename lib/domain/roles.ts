/** Role rules (PRD §5.2). Plain functions: no I/O, no framework. */
import type { Role } from "@/lib/contracts";

/** True when the caller holds at least one of the allowed roles. Admin always counts as every role (PRD §5.2). */
export function hasAnyRole(held: readonly Role[], allowed: readonly Role[]): boolean {
  if (held.includes("admin")) return true;
  return allowed.some((r) => held.includes(r));
}

/** Stable, de-duplicated role list (admin, researcher, reviewer order). */
export function normalizeRoles(roles: readonly Role[]): Role[] {
  const order: Role[] = ["admin", "researcher", "reviewer"];
  return order.filter((r) => roles.includes(r));
}

export interface MemberLike {
  user_id: string;
  roles: readonly Role[];
  status: "active" | "invited" | "removed";
}

function activeAdminIds(members: readonly MemberLike[]): string[] {
  return members.filter((m) => m.status === "active" && m.roles.includes("admin")).map((m) => m.user_id);
}

/**
 * Invariant: an organization always keeps at least one active admin.
 * `nextRoles = null` means the member is being removed.
 */
export function wouldLeaveNoAdmin(members: readonly MemberLike[], targetUserId: string, nextRoles: readonly Role[] | null): boolean {
  const admins = activeAdminIds(members);
  if (!admins.includes(targetUserId)) return false; // target is not an active admin: nothing is lost
  if (nextRoles !== null && nextRoles.includes("admin")) return false;
  return admins.filter((id) => id !== targetUserId).length === 0;
}
