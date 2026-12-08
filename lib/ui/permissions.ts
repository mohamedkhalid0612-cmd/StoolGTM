import type { Role } from "@/lib/contracts/status";

/**
 * Who may do what in the UI, in one place (CR-012 decision 12). The server checks every role again (`requireRole`); this
 * only decides what a page shows.
 *
 *   can(me.roles, "import")    admin or researcher   Import, Add one company by hand, "Add companies" in Home and Companies
 *   can(me.roles, "research")  admin or researcher   start, retry and cancel research
 *   can(me.roles, "review")    admin or reviewer     place and release holds, resolve conflicts
 *   can(me.roles, "admin")     admin                 Members, ICP and offers editing, company search, lists
 *
 * A reviewer never sees "Add companies" or Members (AC70).
 */
export type Ability = "import" | "research" | "review" | "admin";

export const ABILITY_ROLES: Readonly<Record<Ability, readonly Role[]>> = {
  import: ["admin", "researcher"],
  research: ["admin", "researcher"],
  review: ["admin", "reviewer"],
  admin: ["admin"],
};

/** True when any of `roles` grants `ability`. No roles (signed out, still loading) grants nothing. */
export function can(roles: readonly string[] | null | undefined, ability: Ability): boolean {
  if (!roles || roles.length === 0) return false;
  const allowed = ABILITY_ROLES[ability] as readonly string[];
  return roles.some((r) => allowed.includes(r));
}
