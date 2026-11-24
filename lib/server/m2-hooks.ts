/**
 * Hooks that new suppression must trigger (FR-SUP-3). They do nothing yet: research runs arrive in M3 and drafts in M5.
 * The suppression service already calls them with the affected companies, so those milestones only fill in the bodies.
 * Both must stay idempotent and must never throw for an empty list.
 */

/** M3: cancel queued and running research runs for these companies (set `cancel_requested`, status CANCELLED). */
export async function cancelQueuedRunsForCompanies(orgId: string, companyIds: readonly string[]): Promise<number> {
  void orgId;
  void companyIds;
  return 0; // no-op until M3 (research_runs are not created in M2)
}

/** M5: void drafts that have not been exported for these companies (state VOIDED). Exported drafts are never changed. */
export async function voidUnexportedDraftsForCompanies(orgId: string, companyIds: readonly string[]): Promise<number> {
  void orgId;
  void companyIds;
  return 0; // no-op until M5 (drafts are not created in M2)
}
