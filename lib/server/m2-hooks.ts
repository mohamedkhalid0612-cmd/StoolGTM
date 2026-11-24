/**
 * Hooks that new suppression and new holds must trigger (FR-SUP-3). The suppression and hold services call them with the
 * affected companies. Both must stay idempotent and must never throw for an empty list.
 */
import { getDeps } from "./deps";

const CHUNK = 20;

/**
 * M3: stop research for these companies. A QUEUED run becomes CANCELLED at once; a RESEARCHING run gets `cancel_requested`
 * (the executor also re-checks the block before every fetch). The company status is NOT touched: the caller has just set
 * SUPPRESSED or ON_HOLD. Returns the number of runs affected.
 */
export async function cancelQueuedRunsForCompanies(orgId: string, companyIds: readonly string[]): Promise<number> {
  if (companyIds.length === 0) return 0;
  const { store } = await getDeps();
  let affected = 0;
  for (let i = 0; i < companyIds.length; i += CHUNK) {
    const results = await Promise.all(
      companyIds.slice(i, i + CHUNK).map(async (companyId) => {
        const run = await store.getActiveRun(orgId, companyId);
        if (!run) return 0;
        const when = run.status === "QUEUED" && (await store.cancelQueuedRun(orgId, run.id, "Cancelled: the company was suppressed or put on hold")) ? "queued" : (await store.requestRunCancel(orgId, run.id)) ? "running" : null;
        if (!when) return 0;
        await store.audit({ orgId, actor: null, action: "RUN_CANCELLED", targetType: "research_run", targetId: run.id, details: { company_id: companyId, when, reason: "suppressed_or_on_hold" } });
        return 1;
      }),
    );
    affected += results.reduce<number>((a, b) => a + b, 0);
  }
  return affected;
}

/** M5: void drafts that have not been exported for these companies (state VOIDED). Exported drafts are never changed. */
export async function voidUnexportedDraftsForCompanies(orgId: string, companyIds: readonly string[]): Promise<number> {
  void orgId;
  void companyIds;
  return 0; // no-op until M5 (drafts are not created yet)
}
