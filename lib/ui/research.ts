/**
 * Research screen logic that does not depend on React (M3): when the start button is available and why not, the plain-English
 * wording for every run status, how a run-log line is shown, and the polling loop. Owner: WS-FE.
 *
 * Honesty rule (M4): RESEARCHED means pages were read and scored; the facts and the score are shown in the Evidence section.
 * NO_EVIDENCE and NEEDS_RESOLUTION say plainly why there is no score.
 */
import { ACTIVE_RUN_STATUSES, TERMINAL_RUN_STATUSES, type RunDetail, type RunLogEntryView, type RunStatus, type RunSummary } from "@/lib/contracts/run";
import { MAX_RUN_ATTEMPTS } from "@/lib/contracts/run";
import type { CompanyStatus } from "@/lib/contracts/status";
import { api, ApiClientError } from "./api";

export const MAX_PAGES = 10;

export function isActive(status: RunStatus): boolean {
  return ACTIVE_RUN_STATUSES.includes(status);
}

export function isFinished(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.includes(status);
}

/** Company statuses that stop research before any page is read (FR-RES-1). Plain reason for each. */
const GATE_REASONS: Partial<Record<CompanyStatus, string>> = {
  SUPPRESSED: "This company is on your do-not-contact list, so it will not be researched.",
  BLOCKED_EXISTING_CLIENT: "This company is on your existing-client list, so it will not be researched.",
  DUPLICATE: "This company is a duplicate of another one. Research the original instead.",
  ON_HOLD: "This company is on hold. A reviewer or admin has to release the hold before it can be researched.",
};

export interface StartInputs {
  companyStatus: CompanyStatus;
  /** Is there at least one ICP version? Research needs it to know what to look for (AC02). */
  hasIcp: boolean;
  /** Admins and researchers may start research; reviewers may not. */
  canStart: boolean;
  run: Pick<RunSummary, "status"> | null;
}

/** The reason the "Research this company" button is disabled, in plain words, or null when it can be used. */
export function startBlockReason({ companyStatus, hasIcp, canStart, run }: StartInputs): string | null {
  const gate = GATE_REASONS[companyStatus];
  if (gate) return gate;
  if (!canStart) return "Only admins and researchers can start research.";
  if (run && isActive(run.status)) return "Research is already running for this company.";
  if (!hasIcp) return "Set up your ICP first. Research needs to know what a good fit looks like.";
  return null;
}

export type RunTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface RunDescription {
  /** Short headline, always shown as text next to an icon (never colour alone). */
  title: string;
  /** One or two plain sentences. */
  body: string;
  tone: RunTone;
}

function pagesText(n: number): string {
  return `${n} ${n === 1 ? "page" : "pages"}`;
}

/** Plain-English headline and explanation for a run (PRD 6.7 content guidelines, NFR-REL-2). */
export function describeRun(run: RunSummary, domain: string): RunDescription {
  const n = run.pages_fetched;
  switch (run.status) {
    case "QUEUED":
      return { title: "Waiting to start", body: "The research run is in the queue. It starts on its own, and you can leave this page.", tone: "neutral" };
    case "RESEARCHING":
      if (run.cancel_requested) return { title: "Stopping", body: `We will stop before reading the next page. The ${pagesText(n)} already read will be kept.`, tone: "info" };
      return {
        title: "Reading the company's website",
        body: `We read only ${domain}, politely: robots.txt first, one page at a time, at most ${MAX_PAGES} pages. You can leave this page; the run carries on.`,
        tone: "info",
      };
    case "RESEARCHED":
      return {
        title: "Research finished",
        body: `We read ${pagesText(n)} from ${domain}. The facts we found and the score against your ICP are in the Evidence and score section below.`,
        tone: "success",
      };
    case "NO_EVIDENCE":
      return { title: "Nothing we can cite", body: `We read ${pagesText(n)} but found fewer than two facts we can cite, so we did not go further.`, tone: "warning" };
    case "RESTRICTED":
      return {
        title: "The website does not allow automated reading",
        body: `${domain} blocked our request or its robots.txt asks automated readers to stay out. We do not try to get around that, and nothing was written about this company. You can still research it by hand.`,
        tone: "warning",
      };
    case "UNREACHABLE":
      return { title: "The website could not be reached", body: `We could not connect to ${domain}. The domain may be mistyped, or the site may be offline. Check the domain, then try again.`, tone: "danger" };
    case "NEEDS_RESOLUTION":
      return { title: "Needs a person", body: "Something does not add up, for example two pages disagree on a fact. A reviewer or admin can choose the right one in the Evidence and score section below.", tone: "warning" };
    case "CANCELLED":
      return {
        title: "Research was cancelled",
        body: run.partial || n > 0 ? `The ${pagesText(n)} already read were kept, but the run is incomplete. You can run it again.` : "No pages had been read yet. You can run it again whenever you like.",
        tone: "neutral",
      };
    case "FAILED":
      return {
        title: "The research run failed",
        body:
          run.attempts >= MAX_RUN_ATTEMPTS
            ? `It was tried ${MAX_RUN_ATTEMPTS} times and each time something went wrong on our side or the website's. No pages are used from it. Please try again later.`
            : "Something went wrong on our side or the website's. Nothing from this run is used. You can try again.",
        tone: "danger",
      };
  }
}

/** Can "Retry" be offered? Only a FAILED run with fewer than three attempts (contract). */
export function canRetry(run: Pick<RunSummary, "status" | "attempts">): boolean {
  return run.status === "FAILED" && run.attempts < MAX_RUN_ATTEMPTS;
}

// ---- Run log lines ----

/** Host and path only. The query string and fragment are dropped, and nothing but the URL is ever shown (no page text). */
export function hostAndPath(url: string | null): { host: string; path: string } | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return { host: u.host, path: u.pathname || "/" };
  } catch {
    return { host: url.slice(0, 80), path: "" };
  }
}

export function robotsText(decision: RunLogEntryView["robots_decision"]): string {
  switch (decision) {
    case "allowed":
      return "Allowed";
    case "disallowed":
      return "Not allowed";
    case "unavailable":
      return "No robots.txt";
    default:
      return "Not checked";
  }
}

/**
 * Plain words for the run steps the Company board draws (Company choice Y1): Run started, robots.txt read, Page read, Facts saved,
 * Run ended. The server logs the step names on the left; any other step keeps its own words, made readable.
 */
const STEP_WORDS: Readonly<Record<string, string>> = {
  start: "Run started",
  robots: "robots.txt read",
  fetch: "Page read",
  findings: "Facts saved",
  finish: "Run ended",
};

/** Log events are short labels from the server; the five approved steps get their plain words, a stray snake_case one is made readable. */
export function eventText(event: string): string {
  const known = STEP_WORDS[event];
  if (known) return known;
  const s = event.replace(/[_-]+/g, " ").trim();
  if (s.startsWith("robots.txt")) return s; // the file name is written in lower case, as the board draws it
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatLogTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ---- Polling ----

export interface WatchOptions {
  intervalMs?: number;
  /** Consecutive failed reads before giving up (the screen then offers "Check again"). */
  maxFailures?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** Called after each failed read with the number of failures in a row; reset by the next good read. */
  onTrouble?: (failures: number) => void;
}

/**
 * Reads the run every few seconds until it reaches a final status. Returns the final run, or null when stopped through the
 * signal. A missing or forbidden run is thrown at once; temporary network or server trouble is retried up to maxFailures times.
 */
export async function watchRun(runId: string, onUpdate: (run: RunDetail) => void, opts: WatchOptions = {}): Promise<RunDetail | null> {
  const interval = opts.intervalMs ?? 2000;
  const maxFailures = opts.maxFailures ?? 5;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let failures = 0;
  for (;;) {
    await sleep(interval);
    if (opts.signal?.aborted) return null;
    try {
      const run = await api.getRun(runId);
      if (opts.signal?.aborted) return null;
      failures = 0;
      opts.onTrouble?.(0);
      onUpdate(run);
      if (isFinished(run.status)) return run;
    } catch (e) {
      if (opts.signal?.aborted) return null;
      if (e instanceof ApiClientError && [401, 403, 404].includes(e.status)) throw e;
      failures += 1;
      opts.onTrouble?.(failures);
      if (failures >= maxFailures) throw e;
    }
  }
}
