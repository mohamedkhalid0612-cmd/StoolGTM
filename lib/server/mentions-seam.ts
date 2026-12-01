/**
 * THE SEAM between the backend and the public-mentions logic of WS-AI (`lib/research/mentions/run.ts`, CR-008 Phase 1). Joined by the coordinator.
 *
 * The backend calls `getCollectMentions()` with the exact signature of the kickoff:
 *   collectMentions(company: { name; domain; country }, pages: { url; markdown?; links? }[], search: DiscoverySearch, opts?)
 *     => Promise<{ social_links; mentions; counts }>
 * UNTIL WS-AI's PR is merged the function below, `collectMentionsStandIn`, is used: it makes NO search and finds nothing (empty result).
 * THE COORDINATOR MUST SWAP IT: in `defaultCollectMentions` replace the stand-in with
 *   `import { collectMentions } from "@/lib/research/mentions/run"` (see the PR description of WS-BE CR-008).
 * Tests replace it with `setCollectMentionsOverride` (no provider, no network).
 */
import { DiscoveryError } from "@/lib/research/discovery/errors";
import { resolveDiscoverySearch, type DiscoverySearch } from "@/lib/research/discovery/provider";
import { MENTION_SEARCHES_PER_COMPANY } from "@/lib/contracts";
import { createMockMentionSearch } from "@/lib/research/mentions/mock";
import { collectMentions, type CollectMentionsOptions } from "@/lib/research/mentions/run";

export interface MentionsCompany {
  name: string;
  domain: string;
  country: string;
}
export interface MentionsPage {
  url: string;
  markdown?: string;
  links?: string[];
}
export type CollectMentions = (company: MentionsCompany, pages: MentionsPage[], search: DiscoverySearch, opts?: Record<string, unknown>) => Promise<unknown>;

/** STAND-IN (replaced by WS-AI's `collectMentions`): no search, no links, nothing found. */
export const collectMentionsStandIn: CollectMentions = async () => ({
  social_links: [],
  mentions: [],
  counts: { searches: 0, raw: 0, personal_removed: 0, not_about_company: 0, duplicates: 0, kept: 0, social_links: 0 },
});

/** The coordinator swaps this for the real function when the WS-AI PR is merged. */
/** Joined by the coordinator: the real WS-AI logic (`lib/research/mentions/run.ts`). The stand-in above stays for tests that want an empty result. */
export const defaultCollectMentions: CollectMentions = (company, pages, search, opts) => collectMentions(company, pages, search, opts as CollectMentionsOptions | undefined);

export interface MentionsOverride {
  collect?: CollectMentions;
  /** `null` means "no provider is set up". */
  search?: DiscoverySearch | null;
}
let override: MentionsOverride | null = null;

/** Tests replace the logic and the search (no provider, no network). Never used by app code. */
export function setMentionsOverride(o: MentionsOverride | null): void {
  override = o;
}

export const getCollectMentions = (): CollectMentions => override?.collect ?? defaultCollectMentions;

/**
 * The search port for the mentions step, or null when no provider is set up (the step is then skipped, it never fails the run).
 * Same switches as company search (`DISCOVERY_PROVIDER`, `DISCOVERY_ALLOW_REAL=1`).
 */
export function resolveMentionsSearch(env: Record<string, string | undefined> = process.env): DiscoverySearch | null {
  if (override && "search" in override) return override.search ?? null;
  try {
    const base = resolveDiscoverySearch(env); // applies every switch and guard (provider set, DISCOVERY_ALLOW_REAL, production refuses the mock)
    // With the MOCK provider the mentions step uses its own fixtures (companies, platforms, personal profiles to drop, failures), not the company-search fixtures.
    return (env.DISCOVERY_PROVIDER ?? "").trim().toLowerCase() === "mock" ? createMockMentionSearch() : base;
  } catch (e) {
    if (e instanceof DiscoveryError && e.code === "NOT_CONFIGURED") return null;
    throw e;
  }
}

/** Thrown by the counting wrapper when the logic asks for a 4th search. */
export class SearchBudgetExceeded extends Error {
  constructor() {
    super("search budget used");
    this.name = "SearchBudgetExceeded";
  }
}

/** Wraps the port so that at most `MENTION_SEARCHES_PER_COMPANY` calls reach the provider, whatever the logic does. `count()` is how many were made. */
export function budgetedSearch(inner: DiscoverySearch, max: number = MENTION_SEARCHES_PER_COMPANY): { search: DiscoverySearch; count: () => number } {
  let used = 0;
  const search: DiscoverySearch = {
    search: (...args: Parameters<DiscoverySearch["search"]>) => {
      if (used >= max) return Promise.reject(new SearchBudgetExceeded());
      used += 1;
      return inner.search(...args);
    },
  };
  return { search, count: () => used };
}
