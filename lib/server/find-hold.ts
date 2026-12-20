/**
 * CR-018: a people search that finished (found or not) holds its company for FIND_RETRY_DAYS, so the Autopilot does not search the same company again and again. The hold does not outlive a
 * correction of the company's name: a search made under a wrong name ("A2bsoftware" for "A2B Software", owner report 2026-12-20) proves nothing about the right one. Research re-spells a name and
 * writes the audit row COMPANY_RENAMED; a finished search that is older than that row no longer holds. Pure.
 */
export interface CompanyRename {
  company_id: string;
  at: string;
}

/** True when the company was renamed after the search finished (`finishedAt` is the search's finish time). */
export function renamedAfterSearch(renames: readonly CompanyRename[], companyId: string, finishedAt: string | null): boolean {
  if (finishedAt === null) return false;
  const done = Date.parse(finishedAt);
  return renames.some((r) => r.company_id === companyId && Date.parse(r.at) > done);
}
