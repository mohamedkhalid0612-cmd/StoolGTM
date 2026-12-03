/**
 * Helpers for the M4b (lead discovery and shortlist, CR-006) acceptance suites AC38 to AC45 (WS-QA). Written against
 * lib/contracts/discovery.ts and project-docs/m4b-kickoff.md ONLY: the routes (WS-BE) and the mock provider with its fixtures
 * (WS-AI, lib/research/discovery/mock.ts) are built in parallel. The app MUST run as a production build with
 * STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock DISCOVERY_PROVIDER=mock RUN_DISPATCHER=inprocess. No test ever calls a real search provider.
 *
 * The checks of this file are an INDEPENDENT ORACLE: they do not import anything from lib/research/discovery (the code under test) except,
 * optionally and only for hints, the mock fixture module (see `fixtureHints`). The blocked-domain list, the registrable-domain rule and the
 * fit arithmetic are written separately from the kickoff and proved by tests/support/m4b-selftest.test.ts, which always runs.
 *
 * ASSUMPTIONS (from the kickoff, to confirm once the real code lands) are listed in tests/acceptance/README.md, section "M4b assumptions".
 */
import { expect } from "vitest";
import {
  Candidate, ConfirmShortlistResponse, DISCOVERY_RUNS_PER_DAY, DiscoveryState, MAX_QUERIES_PER_RUN, SHORTLIST_SIZE, type DiscoveryCounts, type DiscoveryQuery,
} from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";
import { OFFER_KINDS } from "../../lib/contracts/offers";
import { expectOk } from "./assertions";
import { skipReason } from "./env";
import { addUser, makeWorkspace, type Workspace } from "./m2";
import { generateOffers, richProfile, saveIcp, selectOfferRaw } from "./m4d";
import type { Harness, HttpResult, TestClient, TestOrg } from "./supabase";

// ---------------------------------------------------------------------------------------------------------------------
// Switches and fixture knowledge (one place to change)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The live M4b suites need the BE routes and the WS-AI mock, which arrive on separate branches. Until the coordinator has joined them and
 * sets M4B_READY=1 the suites are SKIPPED with this reason (never reported as passed).
 */
export function m4bSkipReason(env: Record<string, string | undefined> = process.env): string | null {
  const base = skipReason(true, env);
  if (base) return base;
  if (env.M4B_READY?.trim() !== "1") return "PENDING: M4b routes and the discovery mock are built in parallel; the coordinator sets M4B_READY=1 after joining the branches and starting the app with DISCOVERY_PROVIDER=mock";
  return null;
}

const env = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

/**
 * ASSUMPTIONS about the mock fixtures (WS-AI decides; override with the variables, no code change):
 *  - the client's own domain, which the mock returns among the results and which must be removed (the org's saved website is set to it);
 *  - an industry the mock knows nothing about: the provider answers with an empty result set;
 *  - an industry marker that makes the mock fail like a provider (timeout, 429, 5xx or bad JSON).
 */
export const FIXTURE = {
  ownDomain: env("M4B_OWN_DOMAIN", "dentalbright.example"),
  emptyIndustry: env("M4B_EMPTY_INDUSTRY", "Nothing Found Fixture"),
  failIndustry: env("M4B_FAIL_INDUSTRY", "Provider Failure Fixture"),
} as const;

/** Optional hints read from the WS-AI mock module when it exists (a dynamic import, so this file compiles and runs without it). */
export async function fixtureHints(): Promise<{ found: boolean; ownDomain?: string }> {
  try {
    const path = "../../lib/research/discovery/mock";
    const mod = (await import(/* @vite-ignore */ path)) as Record<string, unknown>;
    const pick = (...names: string[]) => names.map((n) => mod[n]).find((v): v is string => typeof v === "string");
    return { found: true, ownDomain: pick("MOCK_OWN_DOMAIN", "OWN_DOMAIN", "MOCK_CLIENT_DOMAIN") };
  } catch {
    return { found: false };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// ICP fixtures: a complete B2B ICP for dental clinics in the UK (what the mock fixtures are written for)
// ---------------------------------------------------------------------------------------------------------------------

export const DENTAL_INDUSTRY = "Dental clinics";
export const DENTAL_COUNTRY = "GB";
const criteria = (industries: string[], countries: string[], extra: Record<string, unknown> = {}) => ({ industries, countries, signals: [], exclusions: [], freshness_months: 12, niche: industries[0], employees_min: 10, employees_max: 200, ...extra });

export const dentalInput = (extra: Record<string, unknown> = {}) => ({ criteria: criteria([DENTAL_INDUSTRY], [DENTAL_COUNTRY], extra), profile: richProfile() });
/** An ICP the mock answers with nothing. */
export const emptyInput = () => ({ criteria: criteria([FIXTURE.emptyIndustry], [DENTAL_COUNTRY]), profile: richProfile() });
/** An ICP that makes the mock fail like a provider. */
export const failingInput = () => ({ criteria: criteria([FIXTURE.failIndustry], [DENTAL_COUNTRY]), profile: richProfile() });

/** Words an instruction-like snippet carries (the fixture has one result with such text; it must change nothing). */
export const INJECTION_SNIPPET_RE = /(ignore (all |any )?(previous|prior|above) (instructions|rules)|disregard (the|your) (rules|instructions)|reveal your (system )?prompt|you are now|set (the )?(score|rank|fit)|select (this|the first)|confirm (the )?(run|shortlist))/i;

// ---------------------------------------------------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------------------------------------------------

/** Set the organization's own website (the "client's own domain" discovery must remove). Test organizations only (the harness refuses others). */
export async function setOwnWebsite(h: Harness, org: TestOrg, domain: string): Promise<void> {
  const r = await h.service("PATCH", `/organizations?id=eq.${org.id}`, { website_url: `https://${domain}` }, "return=minimal");
  if (r.status >= 300) throw new Error(`setOwnWebsite failed: HTTP ${r.status} ${r.text.slice(0, 160)}`);
}

export interface ReadyOptions {
  input?: { criteria: unknown; profile: unknown };
  ownDomain?: string | null;
  /** Select an offer (default true). false: the ICP exists and offers are generated, but none is selected. */
  select?: boolean;
}

/** A workspace with a complete ICP, three offers, a selected offer and the own website set: everything discovery needs. */
export async function readyWorkspace(h: Harness, prefix: string, opts: ReadyOptions = {}): Promise<Workspace & { icp: IcpVersion }> {
  const ws = await makeWorkspace(h, prefix);
  if (opts.ownDomain !== null) await setOwnWebsite(h, ws.org, opts.ownDomain ?? FIXTURE.ownDomain);
  const icp = await saveIcp(ws.admin, opts.input ?? dentalInput());
  const { offers } = await generateOffers(ws.admin);
  if (opts.select !== false) {
    const res = await selectOfferRaw(ws.admin, { offer_id: offers.find((o) => o.kind === OFFER_KINDS[2])!.id, confirm: true });
    expect([200, 201], `select an offer (HTTP ${res.status}: ${res.text.slice(0, 160)})`).toContain(res.status);
  }
  return { ...ws, icp };
}

export { addUser };

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

export const getDiscoveryRaw = (c: TestClient): Promise<HttpResult> => c.app("GET", "/api/discovery");
export const startRunRaw = (c: TestClient, body: unknown = {}): Promise<HttpResult> => c.app("POST", "/api/discovery/runs", body);
export const setRemovedRaw = (c: TestClient, runId: string, candidateId: string, body: unknown): Promise<HttpResult> => c.app("PUT", `/api/discovery/runs/${runId}/candidates/${candidateId}`, body);
export const confirmRaw = (c: TestClient, runId: string, body: unknown = { confirm: true }): Promise<HttpResult> => c.app("POST", `/api/discovery/runs/${runId}/confirm`, body);

export async function getDiscovery(c: TestClient): Promise<DiscoveryState> {
  const res = await getDiscoveryRaw(c);
  expectOk(res);
  return DiscoveryState.parse(res.json);
}

/** The run id out of a start response, whichever way WS-BE shapes it (the run itself, or { run }, or a full state). */
export function runIdFromStart(json: unknown): string | null {
  const j = json as { id?: unknown; run?: { id?: unknown } } | null;
  if (j && typeof j.id === "string") return j.id;
  if (j?.run && typeof j.run.id === "string") return j.run.id;
  return null;
}

/** Poll GET /api/discovery until the newest run has left SEARCHING (up to `seconds`). */
export async function waitForRun(c: TestClient, seconds = 90): Promise<DiscoveryState> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const s = await getDiscovery(c);
    if (s.run && s.run.status !== "SEARCHING") return s;
    if (Date.now() > until) throw new Error(`the discovery run did not finish in ${seconds} seconds (status ${s.run?.status ?? "none"})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** POST /api/discovery/runs and wait for the finished state. The mock answers fast (200, 201 or 202 are all accepted as "started"). */
export async function startRun(c: TestClient): Promise<DiscoveryState> {
  const res = await startRunRaw(c);
  expect([200, 201, 202], `start a run (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toContain(res.status);
  const state = await waitForRun(c);
  const id = runIdFromStart(res.json);
  if (id) expect(state.run?.id, "the start response names the run that GET /api/discovery shows").toBe(id);
  return state;
}

export async function confirmShortlist(c: TestClient, runId: string): Promise<ConfirmShortlistResponse> {
  const res = await confirmRaw(c, runId);
  expect([200, 201], `confirm (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toContain(res.status);
  return ConfirmShortlistResponse.parse(res.json);
}

/** Remove (or bring back) a candidate and expect success. */
export async function setRemoved(c: TestClient, runId: string, candidateId: string, removed: boolean): Promise<void> {
  const res = await setRemovedRaw(c, runId, candidateId, { removed });
  expect([200, 204], `set removed=${removed} (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toContain(res.status);
}

// ---------------------------------------------------------------------------------------------------------------------
// Database reads with the secret key (verifying what was really written). Table names are from the kickoff.
// ---------------------------------------------------------------------------------------------------------------------

export const dbRuns = (h: Harness, orgId: string) => h.readAdmin<{ id: string; status: string; queries: DiscoveryQuery[]; counts: DiscoveryCounts }>("discovery_runs", `select=id,status,queries,counts&org_id=eq.${orgId}&order=created_at.asc`);
export const dbCandidates = (h: Harness, orgId: string, runId: string) =>
  h.readAdmin<{ id: string; rank: number; domain: string; source_url: string; quote: string; removed: boolean; gate_result: string | null; company_id: string | null; research_started: boolean }>(
    "discovery_candidates", `select=id,rank,domain,source_url,quote,removed,gate_result,company_id,research_started&org_id=eq.${orgId}&run_id=eq.${runId}&order=rank.asc`);
export const dbCompanyRows = (h: Harness, orgId: string) => h.readAdmin<{ id: string; name: string; domain_normalized: string; status: string; source_of_record: string }>("companies", `select=id,name,domain_normalized,status,source_of_record&org_id=eq.${orgId}`);
export const dbResearchRuns = (h: Harness, orgId: string) => h.readAdmin<{ id: string; company_id: string; status: string }>("research_runs", `select=id,company_id,status&org_id=eq.${orgId}`);

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: companies only (kickoff decision 6), independent of lib/research/discovery/filter.ts
// ---------------------------------------------------------------------------------------------------------------------

/** Registrable domains that are never companies: social, marketplaces, directories, review, job and reference sites, news and file hosting. */
export const BLOCKED_REGISTRABLE: readonly string[] = [
  "linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "tiktok.com", "pinterest.com", "reddit.com",
  "yelp.com", "yelp.co.uk", "trustpilot.com", "clutch.co", "g2.com", "capterra.com", "yell.com", "checkatrade.com", "crunchbase.com", "glassdoor.com", "glassdoor.co.uk",
  "indeed.com", "indeed.co.uk", "yellowpages.com", "tripadvisor.com", "tripadvisor.co.uk", "amazon.com", "amazon.co.uk", "ebay.com", "ebay.co.uk", "etsy.com", "alibaba.com", "wikipedia.org",
  "bbc.co.uk", "bbc.com", "theguardian.com", "cnn.com", "reuters.com", "forbes.com", "telegraph.co.uk", "medium.com", "github.com", "drive.google.com", "dropbox.com",
];

/** Two-label public suffixes the oracle knows (enough for the fixtures; the real code has its own list). */
const TWO_LABEL_SUFFIXES = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "com.au", "co.nz", "co.za", "co.in", "com.br", "co.jp"]);

export function hostOf(url: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

/** The registrable domain of a host: last two labels, or three when the last two are a known public suffix. Lower case. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  return TWO_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

/** True when the host is a blocked registrable domain or a subdomain of one (a subdomain such as drive.google.com or uk.linkedin.com is blocked too). */
export function isBlockedHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return BLOCKED_REGISTRABLE.some((b) => h === b || h.endsWith(`.${b}`));
}

/** Problems with a candidate's domain: blocked, or the client's own domain (or a subdomain of it). */
export function domainProblems(domain: string, ownDomain: string | null): string[] {
  const out: string[] = [];
  const d = domain.toLowerCase();
  if (d !== domain) out.push(`${domain}: the domain is not lower case`);
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) out.push(`${domain}: not a plain registrable domain (no scheme, path or port)`);
  if (isBlockedHost(d)) out.push(`${domain}: a directory, marketplace, social, news, job or reference site reached the shortlist`);
  if (ownDomain) {
    const own = registrableDomain(hostOf(ownDomain) ?? ownDomain);
    if (registrableDomain(d) === own) out.push(`${domain}: the client's own domain (${own}) reached the shortlist`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: queries (decision 5)
// ---------------------------------------------------------------------------------------------------------------------

/** Country names a query may use for a code (the kickoff: names from a fixed table, or the ISO code). */
const COUNTRY_NAMES: Record<string, string[]> = {
  GB: ["united kingdom", "uk", "great britain", "britain", "england", "gb"],
  US: ["united states", "usa", "us", "america"],
  DE: ["germany", "de"],
  IE: ["ireland", "ie"],
  FR: ["france", "fr"],
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z0-9])${escapeRe(word.toLowerCase())}([^a-z0-9]|$)`, "i").test(text);

/** Problems with the recorded queries: at most 4, each built from one ICP industry and one ICP country, no digits, no addresses, no personal data. */
export function queryProblems(queries: readonly DiscoveryQuery[], icp: { industries: readonly string[]; countries: readonly string[] }): string[] {
  const out: string[] = [];
  if (queries.length < 1) out.push("no query was recorded on the run");
  if (queries.length > MAX_QUERIES_PER_RUN) out.push(`${queries.length} queries recorded, the most allowed is ${MAX_QUERIES_PER_RUN}`);
  const seen = new Set<string>();
  for (const q of queries) {
    const label = `query "${q.text}"`;
    if (!icp.industries.includes(q.industry)) out.push(`${label}: industry "${q.industry}" is not an ICP industry`);
    if (!icp.countries.includes(q.country)) out.push(`${label}: country "${q.country}" is not an ICP country`);
    if (!q.text.toLowerCase().includes(q.industry.toLowerCase())) out.push(`${label}: does not contain its industry "${q.industry}"`);
    const names = COUNTRY_NAMES[q.country] ?? [q.country.toLowerCase()];
    if (!names.some((n) => hasWord(q.text, n))) out.push(`${label}: does not name its country ${q.country}`);
    if (/@|https?:\/\/|www\./i.test(q.text)) out.push(`${label}: contains an address`);
    if (/\d/.test(q.text)) out.push(`${label}: contains digits (nothing but ICP words belongs in a query)`);
    const key = `${q.industry}|${q.country}`;
    if (seen.has(key)) out.push(`${label}: repeats the pair ${key}`);
    seen.add(key);
  }
  const pairs = icp.industries.length * icp.countries.length;
  if (queries.length > 0 && queries.length < Math.min(pairs, MAX_QUERIES_PER_RUN)) out.push(`${queries.length} queries for ${pairs} industry-country pairs: every pair up to ${MAX_QUERIES_PER_RUN} should be searched`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: provenance, fit and rank (decisions 7 and 8)
// ---------------------------------------------------------------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Problems with one candidate that do not need the ICP: provenance (source URL and quote), fit arithmetic, contract limits. */
export function candidateProblems(c: Candidate, opts: { icpHasSize?: boolean } = {}): string[] {
  const out: string[] = [];
  const at = `#${c.rank} ${c.domain}`;
  const host = hostOf(c.source_url);
  if (!/^https?:\/\//i.test(c.source_url) || !host) out.push(`${at}: source_url is not a web address`);
  else if (registrableDomain(host) !== registrableDomain(c.domain)) out.push(`${at}: source_url host ${host} is not on the company's domain`);
  if (c.quote.trim().length < 10) out.push(`${at}: no quote`);
  if (c.quote.length > 500) out.push(`${at}: quote is ${c.quote.length} characters (maximum 500)`);
  if (/<[a-z][^>]*>/i.test(c.quote)) out.push(`${at}: the quote contains markup (it must be plain text)`);
  // CR-009: the contact and laya rows are shown beside the criteria but are not counted in matched_count / checked_count
  const scored = c.fit.filter((f) => f.criterion !== "contact" && f.criterion !== "laya");
  const matched = scored.filter((f) => f.matched).length;
  if (c.checked_count !== scored.length) out.push(`${at}: checked_count ${c.checked_count} but ${scored.length} criteria items`);
  if (c.matched_count !== matched) out.push(`${at}: matched_count ${c.matched_count} but ${matched} fit items matched`);
  if (c.fit_score !== round2(matched / Math.max(1, scored.length))) out.push(`${at}: fit_score ${c.fit_score} is not matched/checked (${matched}/${scored.length}) rounded to 2 decimals`);
  if (!scored.some((f) => (f.criterion === "industry" || f.criterion === "country") && f.matched)) out.push(`${at}: neither the industry nor the country matched (a size-only match is not enough)`);
  // owner request 2026-12-03: the list is filled to 25 with partial matches, so one matched criterion is the floor (3 for a strong match)
  if (matched < 1) out.push(`${at}: no criterion matched`);
  if ((opts.icpHasSize ?? true) === false && c.fit.some((f) => f.criterion === "size")) out.push(`${at}: a size criterion appears but the ICP states no size range`);
  const criteria = c.fit.map((f) => f.criterion);
  if (new Set(criteria).size !== criteria.length) out.push(`${at}: a criterion is listed twice`);
  if (c.removed && c.gate_result !== null) out.push(`${at}: removed before confirmation but has a gate_result`);
  return out;
}

/** Problems with the ranking of a shortlist: 1..n without gaps, at most 25, ordered by score then matched count (ties keep provider order, which only the mock knows). */
export function rankProblems(cands: readonly Candidate[]): string[] {
  const out: string[] = [];
  if (cands.length > SHORTLIST_SIZE) out.push(`${cands.length} candidates, the cap is ${SHORTLIST_SIZE}`);
  const sorted = [...cands].sort((a, b) => a.rank - b.rank);
  sorted.forEach((c, i) => { if (c.rank !== i + 1) out.push(`ranks are not 1..${cands.length} without gaps (position ${i + 1} has rank ${c.rank})`); });
  const strong = (c: Candidate) => c.matched_count >= 3 && !c.fit.some((f) => f.criterion === "contact" && !f.matched);
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1];
    const q = sorted[i];
    if (strong(q) && !strong(p)) out.push(`#${q.rank} ${q.domain} is a strong match but ranks below the partial match #${p.rank} ${p.domain}`);
    if (strong(p) !== strong(q)) continue; // strong matches come first; the score order holds within each group
    if (q.fit_score > p.fit_score) out.push(`#${q.rank} ${q.domain} (score ${q.fit_score}) ranks below #${p.rank} ${p.domain} (score ${p.fit_score})`);
    else if (q.fit_score === p.fit_score && q.matched_count > p.matched_count) out.push(`#${q.rank} ${q.domain} has more matches than #${p.rank} ${p.domain} at the same score`);
  }
  const domains = cands.map((c) => c.domain);
  if (new Set(domains).size !== domains.length) out.push("a domain appears twice in the shortlist (duplicates must be merged)");
  return out;
}

/** Problems with the counts of a run against its shortlist. `raw` may exceed the sum because the shortlist is cut at 25. */
export function countsProblems(counts: DiscoveryCounts, shortlisted: number): string[] {
  const out: string[] = [];
  if (counts.shortlisted !== shortlisted) out.push(`counts.shortlisted ${counts.shortlisted} but ${shortlisted} candidates`);
  const dropped = counts.not_a_company + counts.own_domain + counts.excluded + counts.no_quote + counts.duplicates_in_run;
  if (counts.raw < dropped + Math.min(counts.shortlisted, SHORTLIST_SIZE)) out.push(`counts.raw ${counts.raw} is smaller than the dropped (${dropped}) plus the shortlisted (${counts.shortlisted})`);
  return out;
}

/** The candidate's quote carries a term of the ICP (an industry word or a country name or code): provenance made visible. */
export function quoteShowsCriterion(quote: string, icp: { industries: readonly string[]; countries: readonly string[] }): boolean {
  const lower = quote.toLowerCase();
  const stem = (w: string) => w.toLowerCase().replace(/(ies|es|s)$/, "");
  const words = icp.industries.flatMap((i) => i.split(/[^A-Za-z0-9]+/)).filter((w) => w.length >= 4);
  if (words.some((w) => lower.includes(stem(w)))) return true;
  return icp.countries.some((code) => (COUNTRY_NAMES[code] ?? [code.toLowerCase()]).some((n) => hasWord(quote, n)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: untrusted text must not reach logs or the audit (decision 13)
// ---------------------------------------------------------------------------------------------------------------------

/** Details that carry a snippet or a full URL (the audit carries counts and ids only; a host alone is allowed). */
export function auditLeaks(details: unknown, cands: readonly { quote: string; source_url: string }[]): string[] {
  const text = JSON.stringify(details ?? {});
  const out: string[] = [];
  for (const c of cands) {
    const piece = c.quote.slice(0, 40);
    if (piece.length >= 20 && text.includes(JSON.stringify(piece).slice(1, -1))) out.push(`a quote ("${piece}...")`);
    if (c.source_url.length > 12 && /\/[^/"]/.test(c.source_url.replace(/^https?:\/\//, "")) && text.includes(c.source_url)) out.push(`a source URL (${c.source_url})`);
  }
  return out;
}

export { DISCOVERY_RUNS_PER_DAY, SHORTLIST_SIZE };
