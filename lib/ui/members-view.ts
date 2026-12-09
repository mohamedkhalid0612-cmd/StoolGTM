/**
 * Pure helpers for the Members page (no React): the team numbers, the bar parts and the words, so the page only draws them.
 * Sources: Members choices K1 (the "Your team" card), P1 (invited people in the same list), C2 (the remove confirm).
 */
import type { Member } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { BAR_SWATCH, STATUS_SWATCH, type Swatch } from "@/lib/ui/chart-palette";

/** Active members are hatched dark teal (the default fill), invited ones dotted teal: two patterns, so never colour alone. */
export const MEMBER_SWATCH: Readonly<Record<"active" | "invited", Swatch>> = {
  active: BAR_SWATCH.default,
  invited: STATUS_SWATCH.IMPORTED,
};

export const ROLE_PLURAL: Readonly<Record<Role, string>> = { admin: "Admins", researcher: "Researchers", reviewer: "Reviewers" };
export const ROLE_ORDER: readonly Role[] = ["admin", "researcher", "reviewer"];

export interface TeamNumbers {
  /** Active and invited together: the figure "Members (n)" shows too. */
  total: number;
  active: number;
  invited: number;
  roles: { role: Role; label: string; count: number }[];
}

/** Counts from the member list the page already loaded. Someone with several roles counts in each role. */
export function teamNumbers(members: readonly Member[]): TeamNumbers {
  const people = members.filter((m) => m.status !== "removed");
  return {
    total: people.length,
    active: people.filter((m) => m.status === "active").length,
    invited: people.filter((m) => m.status === "invited").length,
    roles: ROLE_ORDER.map((role) => ({ role, label: ROLE_PLURAL[role], count: people.filter((m) => m.roles.includes(role)).length })),
  };
}

/** The sentence under the role bars (choice K1). */
export function rolesNote(total: number): string {
  return `Someone with several roles counts in each, so the roles add up to more than ${total}.`;
}

/** The confirm text for removing someone (choice C2: an invitation is "withdrawn", a member "loses access"). */
export function removeText(status: Member["status"], orgName: string): string {
  return status === "invited"
    ? `Their invitation is withdrawn. They cannot join ${orgName} unless you invite them again.`
    : `They lose access to ${orgName} immediately. You can invite them again later.`;
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
