/**
 * The Next.js server's implementation of `RunStorePort` (lib/contracts/run.ts). The portable executor talks to the database
 * only through this port. It is built for ONE verified organization: every method loads the run scoped by that organization
 * id, so a run id that belongs to another organization is never read or changed (NFR-SEC-1). All writes go through the
 * service-role `M3Store` methods (users only read research tables, ERR-CO-025).
 */
import type { ClaimedRun, FinishRunInput, Finding, RunBlockedStatus, RunLogInput, RunStorePort, ScoringOutcome } from "@/lib/contracts";
import { MAX_RUN_ATTEMPTS } from "@/lib/contracts";
import { labelCounts } from "@/lib/domain/evidence";
import { blockedStatusOf, boundedDetails, icpCriteriaStrings } from "@/lib/domain/run";
import { countsOnly, type MentionsToSave } from "@/lib/domain/mentions";
import { sameLettersRename, spokenBrandName } from "@/lib/research/discovery/brand";
import type { MentionsSavePort } from "./mentions-step";
import type { Store } from "./store";

export interface RunStoreOptions {
  /** Called after a run went back to QUEUED, so the dispatcher can start the next attempt. */
  onRequeued?: (runId: string) => void;
}

export class RunNotFoundError extends Error {
  constructor() {
    super("Run not found for this organization");
    this.name = "RunNotFoundError";
  }
}

export function createRunStorePort(store: Store, orgId: string, options: RunStoreOptions = {}): RunStorePort & MentionsSavePort {
  async function load(runId: string) {
    const run = await store.getRun(orgId, runId); // scoped by the verified organization id
    if (!run) throw new RunNotFoundError();
    return run;
  }

  /** A company that became blocked or held while the run was going keeps that status (FR-SUP-3). */
  async function setCompanyUnlessBlocked(companyId: string, status: Parameters<Store["setCompanyStatus"]>[2]) {
    const c = await store.getRunCompany(orgId, companyId);
    if (c && blockedStatusOf(c.status) === null) await store.setCompanyStatus(orgId, companyId, status);
  }

  return {
    async claimRun(runId): Promise<ClaimedRun | null> {
      const claimed = await store.claimRun(orgId, runId);
      if (!claimed) return null;
      const company = await store.getRunCompany(orgId, claimed.company_id);
      const icp = await store.latestIcp(orgId);
      if (!company || !icp) {
        await store.finishRun(orgId, runId, { status: "FAILED", pagesFetched: 0, message: "The company or the ICP could not be found, so nothing was researched.", partial: false });
        return null;
      }
      const caps = await store.getOrgCaps(orgId);
      const blocked = blockedStatusOf(company.status);
      if (!blocked) await store.setCompanyStatus(orgId, company.id, "RESEARCHING");
      return {
        runId,
        orgId,
        attempt: claimed.attempts,
        company: { id: company.id, name: company.name, domain: company.domain, country: company.country, employees: company.employees },
        icp: {
          version: icp.version,
          criteria: icpCriteriaStrings(icp.criteria),
          freshness_months: icp.criteria.freshness_months,
          input: {
            industries: icp.criteria.industries,
            countries: icp.criteria.countries,
            employees_min: icp.criteria.employees_min,
            employees_max: icp.criteria.employees_max,
            signals: icp.criteria.signals,
            exclusions: icp.criteria.exclusions,
            freshness_months: icp.criteria.freshness_months,
          },
        },
        limits: { max_pages: Math.min(10, caps.pages_per_company), max_rps: 1, allowed_domain: company.domain },
        blocked,
      };
    },

    async isCancelRequested(runId): Promise<boolean> {
      const run = await load(runId);
      return run.cancel_requested || run.status === "CANCELLED";
    },

    async currentBlock(runId): Promise<RunBlockedStatus | null> {
      const run = await load(runId);
      const company = await store.getRunCompany(orgId, run.company_id);
      return company ? blockedStatusOf(company.status) : null;
    },

    async appendLog(runId, entry: RunLogInput): Promise<void> {
      await load(runId);
      await store.appendRunLog(orgId, runId, {
        event: entry.event.slice(0, 100),
        url: entry.url?.slice(0, 2000),
        http_status: entry.http_status,
        robots_decision: entry.robots_decision,
        details: boundedDetails(entry.details),
      });
    },

    async finishRun(runId, r: FinishRunInput): Promise<void> {
      const run = await load(runId);
      const done = await store.finishRun(orgId, runId, { status: r.status, pagesFetched: r.pagesFetched, message: r.message, partial: r.partial });
      if (!done) return; // already finished or requeued by someone else: never overwrite
      await setCompanyUnlessBlocked(run.company_id, r.companyStatus);
      await store.audit({ orgId, actor: null, action: "RUN_FINISHED", targetType: "research_run", targetId: runId, details: { status: r.status, pages_fetched: r.pagesFetched, partial: r.partial } });
    },

    /** M4: replaces the company's findings with this run's (atomic). Only a run that is still working may write findings. */
    async saveFindings(runId, findings: Finding[], injectionFlagged: boolean): Promise<void> {
      const run = await load(runId);
      if (run.status !== "RESEARCHING") return;
      await store.replaceFindings(orgId, run.company_id, runId, findings, injectionFlagged);
      // A name made from the domain ("A2bsoftware") is re-spelled the way the company's own verified pages write it ("A2B Software"), so every later search by name (LinkedIn people and posts)
      // asks for the right company (owner report 2026-12-20). Only a re-spelling of the same letters and digits; never from a flagged page.
      if (!injectionFlagged) {
        const company = await store.getRunCompany(orgId, run.company_id);
        const spoken = company ? spokenBrandName(company.domain, findings.filter((f) => f.label === "VERIFIED_SOURCE" && f.snippet).map((f) => f.snippet as string)) : null;
        const renamed = company && spoken ? sameLettersRename(company.name, spoken) : null;
        if (renamed) {
          await store.renameCompany(orgId, run.company_id, renamed);
          await store.audit({ orgId, actor: null, action: "COMPANY_RENAMED", targetType: "company", targetId: run.company_id, details: { run_id: runId } }); // ids only; the hold on a finished people search reads this row
        }
      }
      await store.audit({ orgId, actor: null, action: "FINDINGS_SAVED", targetType: "research_run", targetId: runId, details: { company_id: run.company_id, count: findings.length, labels: labelCounts(findings) } });
      if (injectionFlagged) await store.audit({ orgId, actor: null, action: "INJECTION_FLAGGED", targetType: "research_run", targetId: runId, details: { company_id: run.company_id } });
    },

    /** CR-008: saves the public mentions and the company's own social links with this run. Counts only in the audit (no title, snippet or URL). */
    async saveMentions(runId, data: MentionsToSave): Promise<void> {
      const run = await load(runId);
      if (run.status !== "RESEARCHING") return;
      await store.replaceMentions(orgId, run.company_id, runId, data);
      await store.audit({ orgId, actor: null, action: "MENTIONS_SAVED", targetType: "research_run", targetId: runId, details: { company_id: run.company_id, ...countsOnly(data.counts) } });
    },

    /** M4: stores the score, or the reason there is none, for the company of this run (one current score per company). */
    async saveScore(runId, outcome: ScoringOutcome): Promise<void> {
      const run = await load(runId);
      if (run.status !== "RESEARCHING") return;
      const icp = await store.latestIcp(orgId);
      await store.saveScore(orgId, run.company_id, runId, outcome, outcome.score?.icp_version ?? icp?.version ?? 1);
      await store.audit({ orgId, actor: null, action: "SCORE_SAVED", targetType: "research_run", targetId: runId, details: { company_id: run.company_id, status: outcome.status, usable_facts: outcome.usable_facts } });
      if (outcome.status === "NO_EVIDENCE") await store.audit({ orgId, actor: null, action: "NO_EVIDENCE_RECORDED", targetType: "research_run", targetId: runId, details: { company_id: run.company_id, usable_facts: outcome.usable_facts } });
    },

    async requeueOrFail(runId, reason): Promise<boolean> {
      const run = await load(runId);
      if (run.status !== "RESEARCHING") return false;
      if (run.attempts < MAX_RUN_ATTEMPTS) {
        const ok = await store.requeueRun(orgId, runId, "A temporary problem stopped the research. Trying again shortly.");
        if (!ok) return false;
        await store.appendRunLog(orgId, runId, { event: "requeued", details: { attempt: run.attempts, reason: reason.slice(0, 200) } });
        await setCompanyUnlessBlocked(run.company_id, "QUEUED");
        options.onRequeued?.(runId);
        return true;
      }
      const message = `Research could not finish after ${MAX_RUN_ATTEMPTS} tries. ${reason}`.slice(0, 300);
      await store.finishRun(orgId, runId, { status: "FAILED", pagesFetched: run.pages_fetched, message, partial: run.pages_fetched > 0 });
      await setCompanyUnlessBlocked(run.company_id, "FAILED");
      await store.audit({ orgId, actor: null, action: "RUN_FINISHED", targetType: "research_run", targetId: runId, details: { status: "FAILED", attempts: run.attempts } });
      return false;
    },
  };
}
