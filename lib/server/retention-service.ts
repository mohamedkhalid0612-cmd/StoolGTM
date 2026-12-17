/**
 * Milestone 6 (WS-BE-3), privacy: the retention job (NFR-PRIV-2, PRD 5.7, CR-016 D11) and the deletion of a cancelled organization (FR-CAP-5, AC34).
 *
 * What it removes (periods are `RETENTION_DAYS` in the contract): findings and drafts older than 12 months, run log lines older than 24 months, finished LinkedIn tasks older than 90 days, and
 * saved contacts that were not used for 12 months. A draft that still has a live task, and a contact marked do-not-contact, stay.
 *
 * What it NEVER removes: the suppression list, the client list, the companies of an organization that is not being deleted, and the audit log (append-only; its own 24-month limit is a later item).
 * It does not even have a method that could: every deletion goes through `PrivacyStore`, which names its tables.
 *
 * An organization whose `delete_after` has passed is deleted in batches (companies first, in pieces, so one run never holds the database for long). When nothing is left below it, the one deletion
 * record is written (the audit row `ORG_DELETED`, with the organization id as text; checked before it is written, so a repeat adds no second one) and the organization row goes.
 * The organization row is never deleted unless the record exists.
 *
 * Bounded and idempotent: each step deletes at most one batch per run, and a second run finds only what has aged since. A step that fails is logged by error KIND only and never stops the others.
 *
 * Privacy rule: counts and ids only, in the result, in the audit row `RETENTION_RUN` (written only when something was removed or a step failed) and in every log line.
 */
import { RETENTION_DAYS, type RetentionResult } from "@/lib/contracts/governance";
import { kindOf } from "./autopilot-core";
import type { Store } from "./store";

/** Rows one step removes in one run. */
export const RETENTION_BATCH = 200;
/** Organizations one run deletes at most, and the companies it removes from each. */
export const RETENTION_ORGS_PER_RUN = 3;
export const RETENTION_ORG_COMPANIES_PER_RUN = 500;
/** The Autopilot tick runs the job at most this often (the route runs it whenever it is called). */
export const RETENTION_TICK_MIN_GAP_MS = 60 * 60_000;

const DAY_MS = 86_400_000;
const cutoffOf = (now: Date, days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();

export async function runRetention(store: Store, now: Date): Promise<RetentionResult> {
  const result: RetentionResult = { findings_removed: 0, drafts_removed: 0, run_logs_removed: 0, linkedin_tasks_removed: 0, contacts_removed: 0, cancelled_organizations_deleted: 0 };
  let failures = 0;
  /** Runs one step. A failure is logged by kind and counted; the next step still runs. */
  const step = async (name: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
    } catch (e) {
      failures += 1;
      console.warn(`Retention: the ${name} step failed (${kindOf(e)}).`);
    }
  };

  await step("findings", async () => {
    result.findings_removed = await store.retentionDeleteFindings(cutoffOf(now, RETENTION_DAYS.findings), RETENTION_BATCH);
  });
  await step("drafts", async () => {
    result.drafts_removed = await store.retentionDeleteDrafts(cutoffOf(now, RETENTION_DAYS.drafts), RETENTION_BATCH);
  });
  await step("run logs", async () => {
    result.run_logs_removed = await store.retentionDeleteRunLogs(cutoffOf(now, RETENTION_DAYS.run_logs), RETENTION_BATCH);
  });
  await step("tasks", async () => {
    result.linkedin_tasks_removed = await store.retentionDeleteTasks(cutoffOf(now, RETENTION_DAYS.linkedin_tasks), RETENTION_BATCH);
  });
  await step("contacts", async () => {
    result.contacts_removed = await store.retentionDeleteContacts(cutoffOf(now, RETENTION_DAYS.unused_contacts), RETENTION_BATCH);
  });
  await step("organizations", async () => {
    result.cancelled_organizations_deleted = await deleteDueOrganizations(store, now);
  });

  const removed = Object.values(result).reduce((a, b) => a + b, 0);
  if (removed > 0 || failures > 0) {
    // numbers only; the organization column is empty (this is the system's housekeeping over every organization)
    await store.audit({ orgId: null, actor: null, action: "RETENTION_RUN", targetType: "retention", details: { ...result, failures } });
  }
  return result;
}

/** Deletes the organizations whose `delete_after` has passed, one batch each. Returns how many were deleted completely in this run. */
async function deleteDueOrganizations(store: Store, now: Date): Promise<number> {
  const at = now.toISOString();
  let deleted = 0;
  for (const orgId of await store.listOrgsDueForDeletion(at, RETENTION_ORGS_PER_RUN)) {
    try {
      const batch = await store.deleteOrgCompaniesBatch(orgId, at, RETENTION_ORG_COMPANIES_PER_RUN);
      if (!batch.due || batch.remaining > 0) continue; // not due (undone a moment ago), or more companies wait for the next run
      if (!(await store.hasDeletionRecord(orgId))) {
        await store.audit({ orgId: null, actor: null, action: "ORG_DELETED", targetType: "organization", targetId: orgId, details: { organization_id: orgId } });
      }
      // the organization goes only when its record is in the log (the audit write reports no error of its own)
      if (!(await store.hasDeletionRecord(orgId))) continue;
      if (await store.deleteOrganizationIfDue(orgId, at)) deleted += 1;
    } catch (e) {
      console.warn(`Retention: an organization could not be deleted this run (${kindOf(e)}).`);
    }
  }
  return deleted;
}

// ---------------------------------------------------------------------------------------------------------------------
// The call from the Autopilot tick: at most once an hour for the process
// ---------------------------------------------------------------------------------------------------------------------

let lastTickRun = 0;
/** Tests only: forgets when the tick last ran the job. */
export const resetRetentionTickMemory = (): void => {
  lastTickRun = 0;
};

/** The tick's call: runs the job when an hour has passed since this process last ran it. Never throws; a failure is logged by kind. Returns null when it did not run. */
export async function runRetentionFromTick(store: Store, now: Date): Promise<RetentionResult | null> {
  if (now.getTime() - lastTickRun < RETENTION_TICK_MIN_GAP_MS) return null;
  lastTickRun = now.getTime();
  try {
    return await runRetention(store, now);
  } catch (e) {
    console.warn(`Retention: the job could not run (${kindOf(e)}).`);
    return null;
  }
}
