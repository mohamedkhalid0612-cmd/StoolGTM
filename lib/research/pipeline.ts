/**
 * Research pipeline for ONE company (PRD v2.2 section 7.5). A pure orchestrator: every dependency is injected
 * (page fetcher, robots fetch, clock, cancel check, extractor, logger). It reads no environment, calls no real
 * service by itself and has no side effects other than calling what it is given.
 *
 * Order: input check -> blocked/suppressed refusal -> cancel check -> robots.txt -> page choice -> polite fetch
 *        (home page first) -> injection scan (flag only) -> extraction -> code verification -> cross-page conflicts.
 *
 * Hard rules kept here and nowhere else to be bypassed:
 *   - own domain only (polite fetcher, OUT_OF_SCOPE) and at most min(limits.max_pages, 10) page requests;
 *   - robots.txt is fetched first; a disallow-all policy means ZERO page requests;
 *   - at most 1 request per second (DomainRateLimiter never goes faster, whatever max_rps says);
 *   - the page fetcher you inject must use the Firecrawl basic proxy (createFirecrawlFetcher asserts it);
 *   - Claude gets no tools: the Extractor interface takes text and returns text (safety scan rule S4);
 *   - run-log entries hold codes, counts and `host/path` only: never page text, query strings, messages or keys.
 *
 * Status mapping (see lib/research/README.md for the error-code table):
 *   RESEARCHED        at least one finding with a source (VERIFIED_SOURCE, STALE or CONFLICTING)
 *   NO_EVIDENCE       pages were read but nothing is backed by a source (hypotheses only, or empty pages)
 *   RESTRICTED        403/429/401, CAPTCHA, login wall, redirect to another site, robots.txt says no
 *   UNREACHABLE       no page could be fetched (provider or network failures); `retryable` is true
 *   NEEDS_RESOLUTION  the model answer failed the schema twice
 *   CANCELLED         cancel requested; findings found so far are kept (FR-CAP-4, PARTIAL)
 *   FAILED            bad input, AI unavailable (`retryable` true) or an unexpected error
 *   SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE, ON_HOLD   the caller said `blocked`: nothing is fetched
 */
import { Finding, ResearchJobInput, type ResearchJobOutput } from "../contracts/research";
import type { CompanyStatus } from "../contracts/status";
// ../ai/extract is loaded lazily (below) so an M3 run with extraction skipped never loads the Anthropic SDK (Edge Function start-up).
import type { BatchExtractor, Extractor } from "../ai/client";
import { isSameSite, normalizeDomain } from "./domain";
import { ResearchFetchError, type PageFetcher } from "./fetch/firecrawl";
import { createPoliteFetcher } from "./fetch/polite";
import { injectionWarning, type ResearchWarning } from "./injection";
import { selectCandidatePages } from "./pages";
import { DomainRateLimiter, PageBudget, MAX_PAGES_PER_COMPANY, type Clock } from "./rate-limit";
import { extractContactDetails, type ContactDetail } from "./contact-details";
import { fetchLlmsTxt, llmsTxtUrl } from "./llms";
import { fetchRobotsPolicy, type FetchLike } from "./robots";
import { markNameConflict } from "./names";
import { markConflicts } from "./verify";

/** Statuses a caller may pass in `blocked` (the gate check itself is the caller's job). */
export type BlockedStatus = "SUPPRESSED" | "BLOCKED_EXISTING_CLIENT" | "DUPLICATE" | "ON_HOLD";

export type RunLogStep = "start" | "blocked" | "cancel_check" | "robots" | "page_choice" | "fetch" | "scan" | "extract" | "awaiting_ai" | "conflicts" | "finish";

/** One run-log line. Contains no page text, no secrets, no query strings. */
export interface RunLogEntry {
  at: string;
  step: RunLogStep;
  outcome: "ok" | "skipped" | "stopped" | "error";
  /** `host/path` of a page, without scheme or query. */
  page?: string;
  /** Machine code: ResearchFetchError code, ExtractionError code, robots outcome, status. */
  code?: string;
  count?: number;
  /** Full page URL without query string or fragment (FR-LOG-2). */
  url?: string;
  /** HTTP status of the request this line is about (page or robots.txt). */
  httpStatus?: number;
  /** Time the request took, ms (from the injected clock). */
  ms?: number;
  /** 1 when the request needed its single retry. */
  retries?: number;
  /** PRD event name (R4 SITE_INACCESSIBLE, R5 ROBOTS_DISALLOWED, DOMAIN_REDIRECT_BLOCKED, DOMAIN_UNRESOLVED). */
  event?: string;
  /** Host a cross-domain redirect pointed to (named, never requested). */
  redirectHost?: string;
}

export interface PipelineDeps {
  /** Page fetcher, normally createFirecrawlFetcher (basic proxy). The pipeline wraps it in the polite guard. */
  fetchPage: PageFetcher;
  /** Plain fetch used for robots.txt. */
  fetchRobots: FetchLike;
  /** Optional: the same Firecrawl fetcher but with header and footer (where contact details usually are). Used once, for the home page, only when no phone or email was found. */
  fetchFullPage?: PageFetcher;
  clock: Clock;
  isCancelled?: () => boolean | Promise<boolean>;
  /** Required unless `options.skipExtraction` is set (M3: Claude extraction arrives in M4). */
  extractor?: Extractor;
  /**
   * M4 development queue: ONE request for all pages of the run (kickoff decision 3). When set it is used instead of `extractor`:
   * pages are read first, then the batch is asked once (the run log shows `awaiting_ai` while it waits), then every answer is verified in code.
   */
  batchExtractor?: BatchExtractor;
  logger?: (entry: RunLogEntry) => void;
  newId?: () => string;
}

export interface PipelineOptions {
  /** The caller's gate result (suppression, existing client, duplicate, hold). When set, nothing is fetched. */
  blocked?: BlockedStatus;
  /** After this many page fetches in a row fail with FETCH_FAILED the site is treated as down. Default 2. */
  maxConsecutiveFetchFailures?: number;
  /**
   * M3: read pages but do not extract. A run that read at least one page ends RESEARCHED with 0 findings and the log
   * line `extract / skipped / EXTRACTION_NOT_ENABLED`; it is never NO_EVIDENCE. Claude is not called (no extractor needed).
   */
  skipExtraction?: boolean;
}

export interface PipelineResult {
  output: ResearchJobOutput;
  log: RunLogEntry[];
  /** True when the queue may try again (UNREACHABLE or FAILED caused by a temporary problem); it gives up after 3 attempts (NFR-REL-2). */
  retryable: boolean;
}

const logPage = (url: string): string => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return "invalid-url";
  }
};

/** `https://host/path`: no query string, no fragment, no credentials. */
const logUrl = (url: string): string | undefined => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}${u.pathname}`;
  } catch {
    return undefined;
  }
};

const hostOnly = (url: string): string | undefined => {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
};

const warnKey = (w: ResearchWarning): string => `${w.code}|${w.url ?? ""}`;

export async function runResearchPipeline(rawInput: ResearchJobInput, deps: PipelineDeps, options: PipelineOptions = {}): Promise<PipelineResult> {
  const log: RunLogEntry[] = [];
  const at = (): string => new Date(deps.clock.now()).toISOString();
  const emit = (e: Omit<RunLogEntry, "at">): void => {
    const entry = { at: at(), ...e };
    log.push(entry);
    try {
      deps.logger?.(entry);
    } catch {
      /* a failing logger must never change the outcome */
    }
  };

  const findings: Finding[] = [];
  const warnings: ResearchWarning[] = [];
  const warned = new Set<string>();
  const addWarning = (w: ResearchWarning): void => {
    if (warned.has(warnKey(w))) return;
    warned.add(warnKey(w));
    warnings.push(w);
  };
  let pagesRead = 0;
  /** Pages that came back from the site (readable, empty or 404). A blocked, redirected or failed request is NOT a page fetched. */
  let pagesFetched = 0;

  const finish = (status: CompanyStatus, retryable = false, ids?: { run_id: string; company_id: string }): PipelineResult => {
    emit({ step: "finish", outcome: status === "RESEARCHED" || status === "NO_EVIDENCE" ? "ok" : "stopped", code: status, count: findings.length });
    return {
      output: {
        run_id: ids?.run_id ?? (typeof rawInput?.run_id === "string" && rawInput.run_id ? rawInput.run_id : "unknown"),
        company_id: ids?.company_id ?? (typeof rawInput?.company?.id === "string" && rawInput.company.id ? rawInput.company.id : "unknown"),
        status,
        findings: status === "FAILED" && !ids ? [] : findings,
        warnings,
        pages_fetched: Math.min(pagesFetched, MAX_PAGES_PER_COMPANY),
      },
      log,
      retryable,
    };
  };

  // 0. Input check. A malformed job never reaches the network.
  const parsed = ResearchJobInput.safeParse(rawInput);
  if (!parsed.success) {
    emit({ step: "start", outcome: "error", code: "INVALID_INPUT" });
    return finish("FAILED");
  }
  const input = parsed.data;
  const ids = { run_id: input.run_id, company_id: input.company.id };
  let host = normalizeDomain(input.company.domain);
  emit({ step: "start", outcome: "ok", code: "STARTED" });

  if (!isSameSite(host, input.limits.allowed_domain)) {
    emit({ step: "start", outcome: "error", code: "DOMAIN_MISMATCH" });
    return finish("FAILED", false, ids);
  }

  // 1. The caller's gate result wins over everything: zero requests.
  if (options.blocked) {
    emit({ step: "blocked", outcome: "stopped", code: options.blocked });
    return finish(options.blocked, false, ids);
  }

  // 2. Cancel check before any request.
  if (deps.isCancelled && (await deps.isCancelled())) {
    emit({ step: "cancel_check", outcome: "stopped", code: "CANCELLED" });
    return finish("CANCELLED", false, ids);
  }

  try {
    // 3. robots.txt first. It never throws.
    let robots = await fetchRobotsPolicy(host, { fetch: deps.fetchRobots });
    // Some sites answer on www only (or on the bare name only): a timeout, a connection failure or a 5xx on one name is not a robots.txt block.
    // Try the other name once; if it answers, the whole run uses it (same site, same rules).
    // A first failure can be temporary (a network hiccup on our side, a busy site): after both names failed, wait a moment and try both once more
    // before the company is reported as unreachable (six sites were shown "Site not reachable" in the same minute and all answer fine).
    for (let round = 0; round < 2 && robots.outcome === "UNREACHABLE"; round++) {
      if (round === 1) {
        if (!robots.networkError) break; // a timeout or 5xx on robots.txt stays "disallow all" (PRD); only a connection or DNS failure is retried
        await deps.clock.sleep(3000);
        robots = await fetchRobotsPolicy(host, { fetch: deps.fetchRobots });
        if (robots.outcome !== "UNREACHABLE") break;
      }
      const twin = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
      if (isSameSite(twin, input.limits.allowed_domain)) {
        const second = await fetchRobotsPolicy(twin, { fetch: deps.fetchRobots });
        if (second.outcome !== "UNREACHABLE") {
          emit({ step: "robots", outcome: "ok", code: "TWIN_HOST", url: `https://${twin}/robots.txt` });
          host = twin;
          robots = second;
        }
      }
    }
    const robotsUrl = `https://${host}/robots.txt`;
    if (robots.networkError) {
      // DNS or connection failure: the site cannot be reached at all (AC14). Temporary: the queue may try again.
      emit({ step: "robots", outcome: "error", code: "UNREACHABLE", event: "DOMAIN_UNRESOLVED", url: robotsUrl });
      addWarning({ code: "SITE_INACCESSIBLE" });
      return finish("UNREACHABLE", true, ids);
    }
    if (robots.disallowAll) {
      emit({ step: "robots", outcome: "stopped", code: robots.outcome, event: "ROBOTS_DISALLOWED", url: robotsUrl, httpStatus: robots.httpStatus });
      addWarning({ code: "ROBOTS_DISALLOWED" });
      return finish("RESTRICTED", false, ids);
    }
    emit({ step: "robots", outcome: "ok", code: robots.outcome, url: robotsUrl, httpStatus: robots.httpStatus });

    // 4-5. Page choice and polite fetch. The home page comes first because its links refine the list.
    const budget = new PageBudget(input.limits.max_pages);
    const limiter = new DomainRateLimiter(deps.clock, Math.ceil(1000 / input.limits.max_rps));
    const counting: PageFetcher = (url) => deps.fetchPage(url);
    const polite = createPoliteFetcher({
      allowedDomain: host,
      robots,
      limiter,
      budget,
      fetchPage: counting,
      isCancelled: deps.isCancelled,
    });

    const attempted = new Set<string>();
    let queue = selectCandidatePages(host, undefined, budget.max);
    emit({ step: "page_choice", outcome: "ok", count: queue.length });
    // `Disallow: /` is a rule set, not a disallow-all policy: if robots forbids every candidate page, stop before any request.
    // The only thing that can still be read then is the site's own llms.txt, and only if robots.txt allows that exact URL (see ./llms).
    let allDisallowed = false;
    if (queue.length > 0 && queue.every((u) => !robots.isAllowed(u))) {
      emit({ step: "robots", outcome: "stopped", code: "ALL_PAGES_DISALLOWED", event: "ROBOTS_DISALLOWED" });
      addWarning({ code: "ROBOTS_DISALLOWED" });
      allDisallowed = true;
      queue = [];
    }
    let homeRefined = false;
    let fetchFailures = 0;
    let consecutiveFailures = 0;
    const maxFailures = options.maxConsecutiveFetchFailures ?? 2;
    let stop = null as { status: CompanyStatus; retryable: boolean } | null; // also set from closures below
    const ai = options.skipExtraction ? null : await import("../ai/extract");
    const batchPages: { url: string; label: string; markdown: string; retrievedAt: string }[] = [];
    const noteExtraction = (label: string, r: { findings: Finding[]; warnings: ResearchWarning[] }, url: string): void => {
      for (const w of r.warnings) addWarning(w.url ? { ...w, url } : w);
      findings.push(...r.findings);
      emit({ step: "extract", outcome: "ok", page: label, count: r.findings.length });
    };
    const extractionFailed = (label: string, e: unknown): void => {
      if (!ai || !(e instanceof ai.ExtractionError)) throw e;
      emit({ step: "extract", outcome: "error", ...(label ? { page: label } : {}), code: e.code });
      stop = e.code === "SCHEMA_FAILED" ? { status: "NEEDS_RESOLUTION", retryable: false } : e.code === "CANCELLED" ? { status: "CANCELLED", retryable: false } : { status: "FAILED", retryable: true };
    };

    // Company contact details (owner request 2026-12-03): found by code on every page that was read, shown as sourced facts. At most 3 emails, 3 phones, 1 page per company.
    const contactCounts: Record<string, number> = { contact_email: 0, contact_phone: 0, contact_page: 0 };
    const contactSeen = new Set<string>();
    const addContact = (details: ContactDetail[], url: string, retrievedAt: string): void => {
      for (const d of details) {
        const key = `${d.field}|${d.value.toLowerCase().replace(/[^a-z0-9@.+]/g, "")}`;
        if (contactSeen.has(key) || contactCounts[d.field] >= (d.field === "contact_page" ? 1 : 3)) continue;
        contactSeen.add(key);
        contactCounts[d.field]++;
        findings.push(Finding.parse({ id: (deps.newId ?? (() => globalThis.crypto.randomUUID()))(), claim: d.claim, field: d.field, label: "VERIFIED_SOURCE", source_url: url, retrieved_at: retrievedAt, snippet: d.snippet }));
      }
    };
    const contactFrom = (markdown: string, url: string, finalUrl: string): void => {
      if (options.skipExtraction || injectionWarning(finalUrl, markdown)) return; // a page that tries to instruct an AI is not trusted for anything
      addContact(extractContactDetails(markdown, host, url), url, new Date(deps.clock.now()).toISOString());
    };

    // Steps 6-8 for one page of text (a page read the normal way, or llms.txt).
    const processText = async (url: string, label: string, finalUrl: string, markdown: string): Promise<void> => {
      contactFrom(markdown, url, finalUrl);

      // 6. Injection scan: flag only, text stays data.
      const flag = injectionWarning(finalUrl, markdown);
      emit({ step: "scan", outcome: flag ? "stopped" : "ok", page: label, code: flag ? "INJECTION_TEXT_DETECTED" : undefined });
      if (flag) addWarning({ code: "INJECTION_TEXT_DETECTED", url });

      // 7-8. Extraction and code verification (inside extractPage). Skipped in M3.
      if (options.skipExtraction) {
        emit({ step: "extract", outcome: "skipped", page: label, code: "EXTRACTION_NOT_ENABLED" });
        return;
      }
      if (deps.batchExtractor) {
        batchPages.push({ url, label, markdown, retrievedAt: new Date(deps.clock.now()).toISOString() });
        return;
      }
      if (!deps.extractor || !ai) throw new Error("NO_EXTRACTOR");
      const now = new Date(deps.clock.now());
      try {
        const r = await ai.extractPage({
          extractor: deps.extractor,
          page: { url, markdown, retrievedAt: now.toISOString() },
          company: { name: input.company.name },
          icp: { criteria: input.icp.criteria, freshness_months: input.icp.freshness_months },
          now,
          newId: deps.newId,
        });
        noteExtraction(label, r, url);
      } catch (e) {
        extractionFailed(label, e);
      }
    };
    let blockedCode = "";

    for (let i = 0; i < queue.length && !stop; i++) {
      const url = queue[i];
      if (attempted.has(url)) continue;
      attempted.add(url);
      const label = logPage(url);

      let page;
      const started = deps.clock.now();
      const took = (): number => Math.max(0, deps.clock.now() - started);
      const base = { page: label, url: logUrl(url) };
      try {
        page = await polite(url);
        pagesFetched += 1;
        consecutiveFailures = 0;
      } catch (e) {
        if (!(e instanceof ResearchFetchError)) throw e;
        switch (e.code) {
          case "CANCELLED":
            emit({ step: "fetch", outcome: "stopped", ...base, code: "CANCELLED" });
            stop = { status: "CANCELLED", retryable: false };
            break;
          case "RESTRICTED":
            emit({ step: "fetch", outcome: "stopped", ...base, code: "RESTRICTED", event: "SITE_INACCESSIBLE", httpStatus: e.details.status, ms: took(), retries: e.details.retries ?? 0 });
            addWarning({ code: "SITE_INACCESSIBLE", url });
            blockedCode = "RESTRICTED";
            stop = { status: "RESTRICTED", retryable: false };
            break;
          case "DOMAIN_REDIRECT":
            emit({
              step: "fetch",
              outcome: "stopped",
              ...base,
              code: "DOMAIN_REDIRECT",
              event: "DOMAIN_REDIRECT_BLOCKED",
              httpStatus: e.details.status,
              ms: took(),
              retries: e.details.retries ?? 0,
              redirectHost: e.details.finalUrl ? hostOnly(e.details.finalUrl) : undefined,
            });
            addWarning({ code: "DOMAIN_REDIRECT", url });
            stop = { status: "RESTRICTED", retryable: false };
            break;
          case "FETCH_FAILED":
            fetchFailures += 1;
            consecutiveFailures += 1;
            emit({ step: "fetch", outcome: "error", ...base, code: "FETCH_FAILED", event: "SITE_INACCESSIBLE", httpStatus: e.details.status, ms: took(), retries: e.details.retries ?? 0 });
            if (consecutiveFailures >= maxFailures) stop = { status: pagesRead > 0 ? "RESEARCHED" : "UNREACHABLE", retryable: pagesRead === 0 };
            break;
          case "BUDGET_EXHAUSTED":
            emit({ step: "fetch", outcome: "stopped", ...base, code: "BUDGET_EXHAUSTED" });
            i = queue.length;
            break;
          case "ROBOTS_DISALLOWED":
          case "OUT_OF_SCOPE":
            emit({ step: "fetch", outcome: "skipped", ...base, code: e.code, event: e.code === "ROBOTS_DISALLOWED" ? "ROBOTS_DISALLOWED" : undefined });
            break;
        }
        continue;
      }

      // A 404 comes back with an empty body: skip it.
      if (page.status === 404 || page.markdown.trim() === "") {
        emit({ step: "fetch", outcome: "skipped", ...base, code: "EMPTY_OR_404", httpStatus: page.status, ms: took(), retries: page.retries ?? 0 });
        continue;
      }
      pagesRead += 1;
      emit({ step: "fetch", outcome: "ok", ...base, httpStatus: page.status, ms: took(), retries: page.retries ?? 0 });

      // After the home page, add same-site links from it (kept within the budget by selectCandidatePages and PageBudget).
      if (!homeRefined && i === 0) {
        homeRefined = true;
        const refined = selectCandidatePages(host, page.markdown, budget.max);
        queue = [...queue.slice(0, 1), ...refined.filter((u) => !attempted.has(u))];
        i = 0;
      }

      await processText(url, label, page.finalUrl || url, page.markdown);
    }

    // 7b. llms.txt fallback (owner request 2026-12-03): only when NOTHING could be read because robots.txt forbids every page or the site blocks
    // automated reading (403/429/401, captcha, login wall). Never after a redirect to another site. robots.txt must allow /llms.txt itself.
    const blockedByRobots = allDisallowed && pagesRead === 0;
    const blockedBySite = pagesRead === 0 && stop !== null && stop.status === "RESTRICTED" && blockedCode === "RESTRICTED";
    if (blockedByRobots || blockedBySite) {
      const text = await fetchLlmsTxt(host, { fetch: deps.fetchRobots, robots });
      if (text !== null) {
        pagesRead += 1;
        stop = null;
        emit({ step: "fetch", outcome: "ok", page: `${host}/llms.txt`, url: llmsTxtUrl(host), code: "LLMS_TXT_FALLBACK", httpStatus: 200 });
        await processText(llmsTxtUrl(host), `${host}/llms.txt`, llmsTxtUrl(host), text);
      } else if (blockedByRobots) {
        return finish("RESTRICTED", false, ids);
      }
    }

    // 7c. The main-content read drops header and footer, where most contact details sit. When no email or phone was found, read the home page once more
    // with header and footer (robots.txt already allowed it; one more request on the same rate limit).
    if (deps.fetchFullPage && !options.skipExtraction && pagesRead > 0 && (stop === null || stop.status === "RESEARCHED") && contactCounts.contact_email + contactCounts.contact_phone === 0) {
      const home = `https://${host}/`;
      if (robots.isAllowed(home) && !(deps.isCancelled && (await deps.isCancelled()))) {
        try {
          await limiter.acquire(host);
          const full = await deps.fetchFullPage(home);
          if (full.markdown.trim() !== "" && full.status !== 404) {
            contactFrom(full.markdown, home, full.finalUrl || home);
            emit({ step: "fetch", outcome: "ok", page: `${host}/`, url: logUrl(home), code: "CONTACT_FULL_PAGE", httpStatus: full.status });
          }
        } catch {
          emit({ step: "fetch", outcome: "skipped", page: `${host}/`, code: "CONTACT_FULL_PAGE_FAILED" });
        }
      }
    }

    // 8b. Batch extraction (development queue): one request for every page read, only when the reading itself ended normally.
    const readNormally = stop === null || stop.status === "RESEARCHED";
    if (deps.batchExtractor && ai && batchPages.length > 0 && readNormally) {
      const now = new Date(deps.clock.now());
      try {
        const answers = await deps.batchExtractor.extractBatch(
          {
            companyName: input.company.name,
            criteria: input.icp.criteria,
            today: now.toISOString().slice(0, 10),
            pages: batchPages.map((p) => ({ pageUrl: p.url, pageText: p.markdown })),
            meta: { orgId: input.org_id, runId: input.run_id, domain: host },
          },
          { isCancelled: deps.isCancelled, onAwaiting: () => emit({ step: "awaiting_ai", outcome: "ok", code: "awaiting_ai", count: batchPages.length }) },
        );
        for (const p of batchPages) {
          // A normal stop (reading ended early after consecutive failures, `RESEARCHED`) still verifies the answers of the pages that WERE read: only a real stop (cancelled, restricted, failed) skips them (found by the first real research run, 2026-12-02).
          if (stop && stop.status !== "RESEARCHED") break;
          try {
            const r = ai.verifyPageAnswer(
              { page: { url: p.url, markdown: p.markdown, retrievedAt: p.retrievedAt }, icp: { criteria: input.icp.criteria, freshness_months: input.icp.freshness_months }, now, newId: deps.newId },
              Object.prototype.hasOwnProperty.call(answers, p.url) ? answers[p.url] : undefined,
            );
            noteExtraction(p.label, r, p.url);
          } catch (e) {
            extractionFailed(p.label, e);
          }
        }
      } catch (e) {
        extractionFailed("", e);
      }
    }

    // 9. Cross-page conflicts over ALL findings of the company.
    const newId = deps.newId ?? ((): string => globalThis.crypto.randomUUID());
    const finalFindings = options.skipExtraction ? markConflicts(findings) : markNameConflict(markConflicts(findings), input.company.name, newId);
    findings.length = 0;
    findings.push(...finalFindings);
    emit({ step: "conflicts", outcome: "ok", count: findings.filter((f) => f.label === "CONFLICTING").length });

    if (stop && stop.status !== "RESEARCHED") {
      if (stop.status === "UNREACHABLE") addWarning({ code: "SITE_INACCESSIBLE" });
      return finish(stop.status, stop.retryable, ids);
    }
    if (pagesRead === 0) {
      // Every page was missing, robots-skipped or empty. If some requests failed, the site is down; otherwise nothing to find.
      if (fetchFailures > 0) {
        addWarning({ code: "SITE_INACCESSIBLE" });
        return finish("UNREACHABLE", true, ids);
      }
      return finish("NO_EVIDENCE", false, ids);
    }
    if (options.skipExtraction) return finish("RESEARCHED", false, ids);
    const sourced = findings.some((f) => f.source_url !== undefined);
    return finish(sourced ? "RESEARCHED" : "NO_EVIDENCE", false, ids);
  } catch (e) {
    // Unexpected error: only the error class name is logged, never the message (it could contain page or provider text).
    emit({ step: "finish", outcome: "error", code: e instanceof Error ? e.name : "UNKNOWN" });
    return finish("FAILED", true, ids);
  }
}
