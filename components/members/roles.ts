import type { Role } from "@/lib/contracts/status";

/**
 * The three roles with the words of the Members board (choice R2): what each one can do, written from the permission table in
 * `lib/ui/permissions.ts`. The invite card shows these once; member cards show only the three names (choice A1).
 */
export const ROLE_OPTIONS: { value: Role; label: string; description: string }[] = [
  { value: "admin", label: "Admin", description: "Manages members, the ICP, offers, company searches and lists. Can do everything a researcher and a reviewer can." },
  { value: "researcher", label: "Researcher", description: "Imports and adds companies, starts and cancels research and views results." },
  { value: "reviewer", label: "Reviewer", description: "Manages holds and resolves conflicts." },
];
