/**
 * Lead discovery contract (CR-006, milestone M4b). Owner: coordinator.
 *
 * Flow: a COMPLETE ICP and a SELECTED offer exist (the `requireSelectedOffer` gate of M4d) -> the owner starts a discovery run -> the platform
 * searches the web from the ICP's verified industries and countries -> candidate COMPANIES are filtered and ranked by CODE -> the top N become a
 * shortlist with the reason for each match -> the client removes any it does not want and CONFIRMS -> only then are companies created (through the
 * same gates as an import) and research started for the confirmed ones. Nothing is researched before the confirmation (D-16, P-35).
 *
 * Rules that live in CODE (the model is not used at all in discovery):
 *  - company level only: name, website domain, country, and the public page and quote that show why it matches. No personal data, no contacts;
 *  - every candidate has provenance: `source_url` and a `quote` that contains a matched criterion term; a candidate without both is dropped;
 *  - directories, marketplaces, social networks, news and job sites and the client's own domain never reach the shortlist (the list is code, with tests);
 *  - the fit is counted per criterion by code (industry, country, size only when the ICP states one); the shortlist is the top N by that count;
 *  - discovered companies are `source = discovery` and pass EVERY gate (suppression, existing client, duplicate); they do not need the import attestation;
 *  - a daily cap per organization, reserved before the search is called;
 *  - discovery and confirmation write audit events with counts only (no page text, no snippets).
 */
import { OutreachQualification } from "./outreach-qualification";
import { z } from "zod";
import { IcpSignal } from "./icp";
import { ImportRowResult } from "./status";

/** Shortlist size (D-17). A hard cap: the server never keeps more than this many candidates per run. */
export const SHORTLIST_SIZE = 25;
/** Discovery runs per organization per rolling 24 hours (D-17); reserved before the search is called. */
export const DISCOVERY_RUNS_PER_DAY = 25; // raised from 3 to 10 on 2026-11-30 and to 25 on 2026-12-03 at the owner's request while the search is being tuned (P-38); lower it again later
/** Raw search results asked for per query, and the most raw results one run may look at (cost control). */
export const SEARCH_RESULTS_PER_QUERY = 20;
export const MAX_RAW_RESULTS = 60;
/** The most search queries one run may send (cost control). */
export const MAX_QUERIES_PER_RUN = 4;
/**
 * Owner request 2026-12-01: a company is shortlisted only when at least this many of the checked criteria (industry, niche, country, size, signals) are matched.
 * A search snippet is thin, so the best HOMEPAGE_CHECKS_PER_RUN candidates (by the snippet fit) get their own homepage read (robots.txt first, basic proxy, one page each,
 * the page text is never stored) and the criteria are checked on it too. Only the checked candidates can be shortlisted, so a shortlist has at most this many companies.
 */
export const MIN_MATCHED_CRITERIA = 1; // owner request 2026-12-03: the 3-criteria rule is removed; a company shows when it matches at least one criterion (it was 3 from 2026-12-01)
/** Owner request 2026-12-03: the shortlist shows up to SHORTLIST_SIZE companies; when fewer than that are strong, companies with at least this many matched criteria fill it, marked as partial matches. */
export const MIN_FILL_CRITERIA = 1;
export const HOMEPAGE_CHECKS_PER_RUN = 25; // raised from 15 on 2026-12-02: with 15 only 4 companies reached 3 criteria

/** Shown above every shortlist: what it is and what happens next. */
export const SHORTLIST_NOTICE = "These companies were found on public websites. Each matches at least one of your criteria, checked on their own homepage. Use the filter to narrow the list by the criteria you care about. Check them before research starts. Nothing is researched until you confirm.";

/** One search the run sent. Recorded on the run so the owner can see exactly what was asked. */
export const DiscoveryQuery = z.object({
  /** The search text, built by code from one industry and one country of the ICP (no personal data, no free text from the user). */
  text: z.string().min(3).max(300),
  industry: z.string().min(1).max(100),
  country: z.string().length(2),
});
export type DiscoveryQuery = z.infer<typeof DiscoveryQuery>;

/** A raw search result, as the provider port returns it. Untrusted data: used by code only, never shown as HTML, never sent to an AI. */
export const RawSearchResult = z.object({
  url: z.string().max(2000),
  title: z.string().max(300).default(""),
  /** The text snippet the search engine shows for the page. This is the only page text discovery sees. */
  snippet: z.string().max(1000).default(""),
});
export type RawSearchResult = z.infer<typeof RawSearchResult>;

/**
 * `contact` and `laya` (CR-009, owner request 2026-12-02) are shown next to the criteria but are NOT counted in matched_count / checked_count:
 * `contact` = a contact route (contact page, company email, phone) was found on the homepage or /contact page; `laya` = the Laya model's estimate that the
 * company can be reached, a labelled estimate that never decides alone.
 */
export const FitCriterion = z.enum(["industry", "country", "size", "niche", "signal", "contact", "laya"]);
export type FitCriterion = z.infer<typeof FitCriterion>;

/** One criterion of the fit: checked against the quote and the domain. `size` appears only when the ICP states a size range. */
export const FitItem = z.object({
  criterion: FitCriterion,
  /** The ICP value that was looked for (an industry word, a country code, a size range as text). */
  value: z.string().max(100),
  matched: z.boolean(),
  /** Where the match was seen: the search snippet or the company's own homepage (read once, never stored). Absent on older shortlists. */
  via: z.enum(["snippet", "homepage", "llms"]).optional(),
});
export type FitItem = z.infer<typeof FitItem>;

/** Autopilot compares the raw model probability against this inclusive cutoff. */
export const AUTOPILOT_LEAD_SCORE_CUTOFF = 0.90;
export const LeadQualificationScore = z.number().min(0).max(1);

export const LyaEvidenceComparison = z.object({
  score: LeadQualificationScore.nullable(),
  pages: z.number().int().min(0).max(2),
  excerpts: z.number().int().min(0).max(4),
  blocked: z.boolean(),
});
export type LyaEvidenceComparison = z.infer<typeof LyaEvidenceComparison>;

export const Candidate = z.object({
  id: z.string(),
  run_id: z.string(),
  /** 1 = best match. Unique within a run. */
  rank: z.number().int().min(1).max(SHORTLIST_SIZE),
  name: z.string().min(1).max(200),
  /** Registrable website domain, lower case, no scheme or path. */
  domain: z.string().min(3).max(253),
  /** ISO 3166 alpha-2 when the search or the domain showed one, otherwise null. */
  country: z.string().length(2).nullable(),
  /** The public page the match comes from, and the text that shows it. Both are required (FR-DSC-2). */
  source_url: z.string().min(1).max(2000),
  quote: z.string().min(10).max(500),
  fit: z.array(FitItem).min(1).max(8),
  /** matched / checked, 0 to 1, rounded to 2 decimals. Computed by code; shown with the counts, never as a free-form score. */
  fit_score: z.number().min(0).max(1),
  /** Raw LYA-GTM-v1 probability for this shortlist's ICP and offer. */
  lya_qualification_score: LeadQualificationScore.nullable().optional(),
  lya_evidence_comparison: LyaEvidenceComparison.optional(),
  matched_count: z.number().int().min(0).max(6),
  checked_count: z.number().int().min(1).max(6),
  /** True when the client removed this company from the shortlist. A removed company is never created or researched. */
  removed: z.boolean(),
  /** Set after the confirmation: what the gates decided and the company created, if any. */
  gate_result: ImportRowResult.nullable(),
  company_id: z.string().nullable(),
  /** Set after the confirmation when research was started for this company. */
  research_started: z.boolean(),
});
export type Candidate = z.infer<typeof Candidate>;

export const DiscoveryRunStatus = z.enum([
  "SEARCHING", // the search is running
  "SHORTLISTED", // finished: the shortlist waits for the client
  "CONFIRMED", // the client confirmed; companies were created and research started
  "FAILED", // the provider failed or returned nothing usable
]);
export type DiscoveryRunStatus = z.infer<typeof DiscoveryRunStatus>;

/** Counts only: how many results each filter step removed. Shown to the owner ("12 results, 5 directories removed ..."). */
export const DiscoveryCounts = z.object({
  raw: z.number().int().min(0),
  not_a_company: z.number().int().min(0), // directories, marketplaces, social, news, jobs
  own_domain: z.number().int().min(0),
  excluded: z.number().int().min(0), // matched an ICP exclusion word
  no_quote: z.number().int().min(0), // no snippet, or the snippet shows no matched criterion
  duplicates_in_run: z.number().int().min(0),
  shortlisted: z.number().int().min(0).max(SHORTLIST_SIZE),
  /** Homepage checks (owner request 2026-12-01): pages read, pages that could not be read (robots, blocked, error), and candidates dropped for matching fewer than MIN_MATCHED_CRITERIA. */
  pages_read: z.number().int().min(0).optional(),
  pages_failed: z.number().int().min(0).optional(),
  weak_match: z.number().int().min(0).optional(),
});
export type DiscoveryCounts = z.infer<typeof DiscoveryCounts>;

export const DiscoveryRun = z.object({
  id: z.string(),
  icp_version: z.number().int().min(1),
  offer_id: z.string(),
  status: DiscoveryRunStatus,
  queries: z.array(DiscoveryQuery).max(MAX_QUERIES_PER_RUN),
  /** The buying signals the owner chose for THIS search (owner request 2026-11-30: chosen after the offers, on the Find companies step). */
  signals: z.array(IcpSignal).max(2).optional(),
  counts: DiscoveryCounts,
  /** Plain-English line for the page when the run failed or found nothing. */
  message: z.string().max(300).nullable(),
  created_at: z.string(),
  confirmed_at: z.string().nullable(),
});
export type DiscoveryRun = z.infer<typeof DiscoveryRun>;

/**
 * POST /api/discovery/runs (admin). Needs a complete ICP with a niche and a selected offer (409 otherwise). The query comes from the ICP; the only
 * thing the owner adds is which buying signals to look for in this search (expansion, hiring; none is allowed). Signals are chosen HERE, after the
 * offers, and belong to the run, so choosing them does not change the ICP and does not make the offers out of date.
 */
export const StartDiscoveryInput = z.object({ signals: z.array(IcpSignal).max(2).default([]) }).strict();
export type StartDiscoveryInput = z.infer<typeof StartDiscoveryInput>;

/** GET /api/discovery: the latest run with its shortlist, and how much of today's allowance is used. */
export const DiscoveryState = z.object({
  outreach_qualifications: z.array(OutreachQualification).optional(),
  run: DiscoveryRun.nullable(),
  candidates: z.array(Candidate),
  runs_today: z.number().int().min(0),
  runs_per_day: z.literal(DISCOVERY_RUNS_PER_DAY),
  /** True when the selected offer or the ICP version changed after this run was made: the shortlist is old and should be made again. */
  stale: z.boolean(),
});
export type DiscoveryState = z.infer<typeof DiscoveryState>;

/** PUT /api/discovery/runs/[id]/candidates/[candidateId] (admin): remove or bring back one company before confirming. */
export const SetCandidateRemovedInput = z.object({ removed: z.boolean() }).strict();
export type SetCandidateRemovedInput = z.infer<typeof SetCandidateRemovedInput>;

/** The confirmation text the page shows next to the button (research uses credits). */
export const CONFIRM_RESEARCH_TEXT = "Research will start for the companies that are not removed. Each one uses research credits, companies already on your list are not added again, and clients and do-not-contact companies are added but not researched.";

/** POST /api/discovery/runs/[id]/confirm (admin). `confirm` must be true. The server creates companies through the gates and starts research for those it created. */
export const ConfirmShortlistInput = z.object({ confirm: z.literal(true) }).strict();
export type ConfirmShortlistInput = z.infer<typeof ConfirmShortlistInput>;

export const ConfirmShortlistResponse = z.object({
  run: DiscoveryRun,
  candidates: z.array(Candidate),
  /** Counts by gate result, e.g. { ACCEPTED: 14, DUPLICATE: 2, SUPPRESSED: 1 }, and how many research runs were started. */
  results: z.record(z.string(), z.number().int().min(0)),
  research_started: z.number().int().min(0),
});
export type ConfirmShortlistResponse = z.infer<typeof ConfirmShortlistResponse>;

/** How a discovered company is recorded in `source_of_record` (no attestation; the source is the public page). */
export const discoverySourceOfRecord = (sourceUrl: string): string => `discovery: ${sourceUrl}`.slice(0, 300);
