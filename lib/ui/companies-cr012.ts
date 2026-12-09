/**
 * Logic of the CR-012 Companies, Company and Holds pages that does not need React (unit-tested in companies-cr012.test.ts).
 *
 *   parseCompaniesParams(search)         the status, search and page kept in the page address (Companies choice U1)
 *   companiesHref({ status, q, page })   the address for a filter: /companies?status=ON_HOLD&q=harbour&page=2
 *   heldByText(hold)                     "Held by you" | "Held by a teammate" | "Held automatically" (Holds choice 2 A)
 *   sortHeldNewestFirst(list)            newest hold first (the server sorts by the date a company was added)
 *   holdReasonCounts(list)               how many held companies have each reason, counted on the page (Holds choice 4 A)
 *   statusCardParts(counts)              the non-empty statuses of the status card, in the board's order
 *   statusTableRows(counts)              all 15 statuses with their counts, then "All statuses"
 */
import type { CompanySummary } from "@/lib/contracts/company";
import { CompanyStatus, type HoldReason } from "@/lib/contracts/status";

export interface CompaniesParams {
  status: CompanyStatus | "";
  q: string;
  page: number;
}

/** Reads `status`, `q` and `page` from an address. A status that is not one of the 15, or a page that is not a whole number from 1, is ignored. */
export function parseCompaniesParams(search: { get(name: string): string | null }): CompaniesParams {
  const status = CompanyStatus.safeParse(search.get("status") ?? "");
  const pageNumber = Number.parseInt(search.get("page") ?? "1", 10);
  return {
    status: status.success ? status.data : "",
    q: (search.get("q") ?? "").trim().slice(0, 200),
    page: Number.isFinite(pageNumber) && pageNumber >= 1 ? pageNumber : 1,
  };
}

/** The address of the Companies page for a filter. Empty values and page 1 are left out. */
export function companiesHref({ status, q, page }: Partial<CompaniesParams>): string {
  const p = new URLSearchParams();
  if (status) p.set("status", status);
  if (q?.trim()) p.set("q", q.trim());
  if (page && page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `/companies?${s}` : "/companies";
}

export type HoldInfo = NonNullable<CompanySummary["open_hold"]>;

export function heldByText(hold: HoldInfo["placed_by"] | undefined): string {
  switch (hold) {
    case "you":
      return "Held by you";
    case "teammate":
      return "Held by a teammate";
    case "automatic":
      return "Held automatically";
    default:
      return "Held";
  }
}

/** "3 Dec" with a non-breaking space, so the day and the month never split over two lines. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(d).replace(" ", " ");
}

/** Spoken or written in full: "Held by a teammate on 2 Dec" (the card shows "Held by a teammate · 2 Dec"). */
export function heldByLine(hold: HoldInfo | undefined): string {
  if (!hold) return "Held";
  const date = shortDate(hold.placed_at);
  return date ? `${heldByText(hold.placed_by)} · ${date}` : heldByText(hold.placed_by);
}

/** Newest hold first. Rows without hold details keep their order after the ones that have them. */
export function sortHeldNewestFirst<T extends Pick<CompanySummary, "open_hold">>(list: readonly T[]): T[] {
  const at = (c: T): number => (c.open_hold ? Date.parse(c.open_hold.placed_at) : Number.NEGATIVE_INFINITY);
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const d = at(b.c) - at(a.c);
      return Number.isNaN(d) || d === 0 ? a.i - b.i : d;
    })
    .map((x) => x.c);
}

export const HOLD_REASON_ORDER: readonly HoldReason[] = ["PERSONAL_DATA_RISK", "REGION_RULES_UNKNOWN", "MANUAL"];

/** Held companies per reason; `none` counts the ones with no reason recorded (shown only when it is above 0). */
export function holdReasonCounts(list: readonly Pick<CompanySummary, "hold_reason">[]): { byReason: Record<HoldReason, number>; none: number } {
  const byReason: Record<HoldReason, number> = { PERSONAL_DATA_RISK: 0, REGION_RULES_UNKNOWN: 0, MANUAL: 0 };
  let none = 0;
  for (const c of list) {
    if (c.hold_reason) byReason[c.hold_reason] += 1;
    else none += 1;
  }
  return { byReason, none };
}

/** Status card parts in the order of the 15 statuses (the order of the board's bar and pills), leaving out statuses with no companies. */
export function statusCardParts(counts: Readonly<Record<CompanyStatus, number>>): { status: CompanyStatus; count: number }[] {
  return CompanyStatus.options.filter((s) => (counts[s] ?? 0) > 0).map((s) => ({ status: s, count: counts[s] }));
}

/** "Show as table" rows: every status, including 0, then the total. `label` turns a status into its name. */
export function statusTableRows(counts: Readonly<Record<CompanyStatus, number>>, label: (s: CompanyStatus) => string): { label: string; count: number }[] {
  const rows = CompanyStatus.options.map((s) => ({ label: label(s), count: counts[s] ?? 0 }));
  return [...rows, { label: "All statuses", count: rows.reduce((n, r) => n + r.count, 0) }];
}
