import type { Role } from "@/lib/contracts/status";

/** Role descriptions follow PRD 5.2. */
export const ROLE_OPTIONS: { value: Role; label: string; description: string }[] = [
  { value: "admin", label: "Admin", description: "Manages members, the ICP, lists and usage. Can do everything a researcher and a reviewer can." },
  { value: "researcher", label: "Researcher", description: "Imports companies, starts and cancels research, generates drafts and views results." },
  { value: "reviewer", label: "Reviewer", description: "Approves, edits or rejects drafts, manages holds and resolves conflicts, exports approved drafts." },
];
