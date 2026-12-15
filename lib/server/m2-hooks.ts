/**
 * Hooks that new suppression and new holds must trigger (FR-SUP-3). The suppression and hold services call them with the
 * affected companies. Both must stay idempotent and must never throw for an empty list.
 */
import { DRAFT_VOIDABLE_STATES } from "@/lib/contracts";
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

/**
 * M5 (FR-SUP-3, AC10, kickoff decision 14): void every draft of these companies that has not left the product. Every draft in a voidable state
 * (`DRAFT_VOIDABLE_STATES`, which includes APPROVED) becomes VOIDED with an audit row DRAFT_VOIDED (ids, version and the earlier state; never text).
 * An EXPORTED, REJECTED or already VOIDED draft never changes. Idempotent, and an empty list does nothing. Each move is a compare-and-set, so a draft that
 * was exported a moment ago stays exported. Returns the number of drafts voided.
 */
export async function voidUnexportedDraftsForCompanies(orgId: string, companyIds: readonly string[]): Promise<number> {
  if (companyIds.length === 0) return 0;
  const { store } = await getDeps();
  const rows = await store.listDraftsOfCompanies(orgId, companyIds, DRAFT_VOIDABLE_STATES);
  let voided = 0;
  for (const row of rows) {
    const moved = await store.transitionDraft(orgId, row.id, DRAFT_VOIDABLE_STATES, "VOIDED");
    if (!moved) continue; // it changed meanwhile and can no longer be voided (exported just now)
    await store.audit({
      orgId,
      actor: null,
      action: "DRAFT_VOIDED",
      targetType: "draft",
      targetId: row.id,
      details: { company_id: row.company_id, version: row.version, ...(row.sequence === 2 ? { sequence: 2 } : {}), from_state: row.state, reason: "suppressed_or_blocked" },
    });
    voided += 1;
  }
  return voided;
}
