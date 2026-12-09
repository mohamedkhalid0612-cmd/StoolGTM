/**
 * Pure helpers of the search dialog (CR-012 App frame board rows 6 and 7; page choices App frame 2 A and 3). No React here.
 *
 * Search looks through companies by name and website address (the existing company list, up to 5, newest first) and
 * through shortcuts to pages ("Go to Holds"), which are matched here in the browser against the page names in the top bar.
 * Nothing is searched before 2 letters are typed, and the company request waits for a 250 ms pause in typing.
 */
import type { LucideIcon } from "lucide-react";
import type { CompanySummary } from "@/lib/contracts/company";
import type { CompanyStatus } from "@/lib/contracts/status";

/** Letters needed before anything is searched ("Type at least 2 letters to search."). */
export const SEARCH_MIN_CHARS = 2;
/** Pause in typing before the company request is sent. */
export const SEARCH_DEBOUNCE_MS = 250;
/** Most companies in the list (page_size of the request). */
export const SEARCH_COMPANY_LIMIT = 5;

/** The words under the search box (board row 6 and the states under row 7). */
export const SEARCH_WORDS = {
  placeholder: "Search companies and pages",
  idle: "Type part of a company name or website address, or a page name.",
  short: `Type at least ${SEARCH_MIN_CHARS} letters to search.`,
  searching: "Searching…",
  failed: "The search did not work. Please try again.",
  emptyHint: "Try part of a company name or website address.",
  noResults: "No results",
} as const;

/** What the typed text allows: nothing typed, too short, or ready to search. */
export type SearchPhase = "idle" | "short" | "ready";

/** The typed text as it is searched: trimmed, runs of spaces collapsed to one. */
export function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function searchPhase(raw: string): SearchPhase {
  const q = normalizeQuery(raw);
  if (q.length === 0) return "idle";
  return q.length < SEARCH_MIN_CHARS ? "short" : "ready";
}

/** A page of the app that can be reached from search: the same list and order as the bar (`navFor(roles)`). */
export interface PageShortcutSource {
  href: string;
  label: string;
  icon: LucideIcon;
}

/** Pages whose name contains the typed text, in the bar's order. Page names only; the caller passes the pages the role can open. */
export function matchPages<T extends { label: string }>(pages: readonly T[], raw: string): T[] {
  const q = normalizeQuery(raw).toLowerCase();
  if (q.length < SEARCH_MIN_CHARS) return [];
  return pages.filter((p) => p.label.toLowerCase().includes(q));
}

export const pageShortcutLabel = (page: { label: string }): string => `Go to ${page.label}`;

export const companyHref = (id: string): string => `/companies/${encodeURIComponent(id)}`;

export type SearchOption =
  | { kind: "company"; id: string; href: string; name: string; domain: string; status: CompanyStatus }
  | { kind: "page"; id: string; href: string; label: string; icon: LucideIcon };

export interface SearchOptionGroups {
  companies: Extract<SearchOption, { kind: "company" }>[];
  pages: Extract<SearchOption, { kind: "page" }>[];
  /** Companies first, then pages: the order the arrow keys walk through. */
  options: SearchOption[];
}

/** The two groups of the list. Option ids are stable per company or page, so the active option survives a refresh. */
export function buildOptionGroups(companies: readonly CompanySummary[], pages: readonly PageShortcutSource[]): SearchOptionGroups {
  const c = companies.slice(0, SEARCH_COMPANY_LIMIT).map((x) => ({ kind: "company" as const, id: `company-${x.id}`, href: companyHref(x.id), name: x.name, domain: x.domain, status: x.status }));
  const p = pages.map((x) => ({ kind: "page" as const, id: `page-${x.href.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-")}`, href: x.href, label: pageShortcutLabel(x), icon: x.icon }));
  return { companies: c, pages: p, options: [...c, ...p] };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 companies and 1 page", "1 company", "3 pages". "No results" when both are empty. */
export function resultsSummary(companies: number, pages: number): string {
  if (companies === 0 && pages === 0) return SEARCH_WORDS.noResults;
  const parts = [companies > 0 ? plural(companies, "company", "companies") : "", pages > 0 ? plural(pages, "page", "pages") : ""].filter(Boolean);
  return parts.join(" and ");
}

/** The heading of the empty box: No companies match “zeta”. */
export const noMatchTitle = (raw: string): string => `No companies match “${normalizeQuery(raw)}”`;

/** The next active option for ArrowDown (+1) and ArrowUp (-1), wrapping at both ends. -1 when there is nothing to move through. */
export function moveActive(current: number, delta: 1 | -1, length: number): number {
  if (length <= 0) return -1;
  if (current < 0 || current >= length) return delta === 1 ? 0 : length - 1;
  return (current + delta + length) % length;
}

/** What the page-level `Ctrl + K` / `⌘ K` shortcut answers to. */
export function isSearchShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === "k";
}
