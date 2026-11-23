/** Access decision for a request (NFR-SEC-2/3). Pure: the server layer supplies the facts and performs the side effects. */
import type { Role } from "@/lib/contracts";
import { hasAnyRole } from "./roles";

export type Decision = "ok" | "unauthenticated" | "org_not_found" | "forbidden";

export interface SessionFacts {
  userId: string | null;
  /** Roles from the user's ACTIVE membership; null when the user has no active membership (never joined, or removed). */
  roles: readonly Role[] | null;
}

export function decideAccess(facts: SessionFacts, allowed?: readonly Role[]): Decision {
  if (!facts.userId) return "unauthenticated";
  if (!facts.roles) return "org_not_found";
  if (allowed && !hasAnyRole(facts.roles, allowed)) return "forbidden";
  return "ok";
}
