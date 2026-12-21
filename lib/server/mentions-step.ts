/**
 * The public-mentions step of a research run (CR-008 Phase 1, kickoff decision 6), joined to the portable executor WITHOUT changing it.
 *
 * `withMentions(store, deps)` returns a decorated run store and page reader:
 *  - the page reader remembers the pages the executor fetched (url + markdown, nothing is fetched twice);
 *  - the executor ends a run with `store.finishRun`; right BEFORE that call the step runs: `collectMentions(company, pages, search)`,
 *    the result is saved with the run, a run-log line `mentions` with COUNTS ONLY is written, and the final run message gets the warning
 *    "Public search did not finish" when the step failed.
 * Rules: every failure is caught (the run still finishes with its website findings), a cancelled run skips the step, no provider set up
 * skips it with "Public search is not set up yet", at most 3 searches per run (counted here, whatever the logic does), and mentions never
 * touch the score or any label. Nothing from a title, snippet or error message goes into the log or the audit.
 */
import type { RunLogInput, RunStatus, RunStorePort } from "@/lib/contracts";
import { MENTION_SEARCHES_PER_COMPANY } from "@/lib/contracts";
import { companyNameFor } from "@/lib/research/discovery/brand";
import { CollectedMentions, NOT_SET_UP_MESSAGE, SEARCH_CANCELLED_MESSAGE, SEARCH_FAILED_MESSAGE, prepareMentions, type MentionsToSave } from "@/lib/domain/mentions";
import type { ExecuteRunDeps } from "./execute-run";
import { extractSocialLinks } from "@/lib/research/mentions/social-links";
import { budgetedSearch, getCollectMentions, resolveMentionsSearch, type MentionsPage } from "./mentions-seam";

/** The extra method `createRunStorePort` provides (the Edge Function store has none: the step is then skipped silently). */
export interface MentionsSavePort {
  saveMentions(runId: string, data: MentionsToSave): Promise<void>;
}
export type MentionsRunStore = RunStorePort & Partial<MentionsSavePort>;

/** Runs that finished their website work. Cancelled, restricted, unreachable, blocked and failed runs skip the step. */
const ELIGIBLE: readonly RunStatus[] = ["RESEARCHED", "NO_EVIDENCE", "NEEDS_RESOLUTION"];
const MAX_PAGES_KEPT = 10;
const DEFAULT_TIMEOUT_MS = 60_000;

export interface MentionsStepOptions {
  timeoutMs?: number;
  now?: () => Date;
}

export function withMentions(inner: MentionsRunStore, deps: ExecuteRunDeps, options: MentionsStepOptions = {}): { store: RunStorePort; deps: ExecuteRunDeps } {
  const save = inner.saveMentions?.bind(inner);
  if (!save) return { store: inner, deps };
  const saveRows: NonNullable<typeof save> = save;

  let company: { name: string; domain: string; country: string } | null = null;
  const pages: MentionsPage[] = [];

  const log = async (runId: string, details: Record<string, unknown>): Promise<void> => {
    const entry: RunLogInput = { event: "mentions", details };
    try {
      await inner.appendLog(runId, entry);
    } catch {
      // A log line can never change the outcome of the run.
    }
  };

  /** The company's own social links need no search (they are read from the pages already fetched), so they are kept even when the public search is not set up, is out of credits or fails. */
  async function saveLinksOnly(runId: string): Promise<void> {
    try {
      const social_links = extractSocialLinks(pages);
      if (social_links.length === 0) return;
      await saveRows(runId, prepareMentions({ social_links, mentions: [], counts: {} } as CollectedMentions, 0, (options.now?.() ?? new Date()).toISOString()));
    } catch {
      // never changes the outcome of the run
    }
  }

  /** Runs the step. Never throws. Returns the warning to add to the run message, or null. */
  async function step(runId: string): Promise<string | null> {
    if (!company) return null;
    try {
      if (await inner.isCancelRequested(runId)) {
        await log(runId, { outcome: "stopped", code: "CANCELLED", message: SEARCH_CANCELLED_MESSAGE });
        return null;
      }
      const base = resolveMentionsSearch();
      if (!base) {
        await saveLinksOnly(runId);
        await log(runId, { outcome: "stopped", code: "NOT_SET_UP", message: NOT_SET_UP_MESSAGE });
        return null;
      }
      const { search, count } = budgetedSearch(base, MENTION_SEARCHES_PER_COMPANY);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        });
        const raw = await Promise.race([getCollectMentions()(company, pages, search), timeout]);
        const parsed = CollectedMentions.parse(raw); // a bad shape is a failure of this step only
        const data = prepareMentions(parsed, Math.min(count(), MENTION_SEARCHES_PER_COMPANY), (options.now?.() ?? new Date()).toISOString());
        await saveRows(runId, data);
        const c = data.counts;
        await log(runId, {
          outcome: "ok",
          code: "SEARCHED",
          count: c.kept,
          kept: c.kept,
          searches: c.searches,
          raw: c.raw,
          personal_removed: c.personal_removed,
          not_about_company: c.not_about_company,
          duplicates: c.duplicates,
          social_links: c.social_links,
          message: "Public mentions collected",
        });
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch {
      await saveLinksOnly(runId);
      // Never logged with its message: it could carry provider text. Counts and a fixed code only.
      await log(runId, { outcome: "error", code: "SEARCH_FAILED", message: SEARCH_FAILED_MESSAGE });
      return SEARCH_FAILED_MESSAGE;
    }
  }

  const store: RunStorePort = {
    ...inner,
    async claimRun(runId) {
      const claimed = await inner.claimRun(runId);
      company = claimed ? { name: companyNameFor(claimed.company.name, claimed.company.domain), domain: claimed.company.domain, country: claimed.company.country } : null;
      pages.length = 0;
      return claimed;
    },
    async finishRun(runId, r) {
      let result = r;
      if (ELIGIBLE.includes(r.status)) {
        const warning = await step(runId);
        if (warning) {
          const suffix = ` ${warning}.`;
          result = { ...r, message: `${r.message.slice(0, 300 - suffix.length)}${suffix}` };
        }
      }
      return inner.finishRun(runId, result);
    },
    // Optional methods keep working through the spread (`saveFindings`, `saveScore`); methods use `inner` so `this` is never needed.
    isCancelRequested: (runId) => inner.isCancelRequested(runId),
    currentBlock: (runId) => inner.currentBlock(runId),
    appendLog: (runId, entry) => inner.appendLog(runId, entry),
    requeueOrFail: (runId, reason) => inner.requeueOrFail(runId, reason),
    ...(inner.saveFindings ? { saveFindings: (runId, findings, flagged) => inner.saveFindings!(runId, findings, flagged) } : {}),
    ...(inner.saveScore ? { saveScore: (runId, outcome) => inner.saveScore!(runId, outcome) } : {}),
  };

  const wrappedDeps: ExecuteRunDeps = {
    ...deps,
    // the full home page (header and footer) is where a company lists its social links; the main-content read drops them
    ...(deps.fetchFullPage ? { fetchFullPage: async (url: string) => {
      const res = await deps.fetchFullPage!(url);
      if (res.status >= 200 && res.status < 300) pages.splice(MAX_PAGES_KEPT - 1, pages.length, { url: res.finalUrl, markdown: res.markdown });
      return res;
    } } : {}),
    fetchPage: async (url) => {
      const res = await deps.fetchPage(url);
      if (pages.length < MAX_PAGES_KEPT && res.status >= 200 && res.status < 300) pages.push({ url: res.finalUrl, markdown: res.markdown });
      return res;
    },
  };
  return { store, deps: wrappedDeps };
}
