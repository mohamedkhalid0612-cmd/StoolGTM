/**
 * Mock additions for CR-012 decision 15 (ICP and Offers pages). The existing mock routes stay as they are; these handlers go in front of them
 * (one registration line in handlers.ts) and either answer fully (the two GET routes, which gain the new fields) or check a daily limit and then
 * fall through to the original handler (the two generate routes: a handler that returns nothing hands the request on).
 *
 * What they add, matching the boards (RedesignIcp, RedesignOffers):
 *  - `created_by_email` on every ICP version (ICP choice H1);
 *  - `website_reads: { used, limit }` on GET /api/icp, admins only, counted from the reads started in the last 24 hours (a failed read counts too) (ICP "show website reads", C1);
 *  - `drafts: { used, limit }` on GET /api/offers, admins only (Offers choice D1);
 *  - the daily refusals (429) with the server's own words, so "Daily limit reached" is reachable;
 *  - the part bars: GET /api/icp scores each version with the live code (`lib/domain/icp-analysis.ts`), not the older formula (ICP choice 10).
 *
 * Flags in the page address (test build only; each is kept for the rest of the session, like `?mock-seed=`):
 *   ?mock-reads=3       3 website reads already used in the last 24 hours (5 or more: the limit is reached)
 *   ?mock-drafts=10     10 offer drafts already used in the last 24 hours (10: the limit is reached)
 *   ?mock-icp-fail=1    every website read fails ("We could not read your website"); =0 turns it off
 *   ?mock-delay=60000   every ICP read and offer draft takes this many milliseconds (shows the "working" states)
 *   ?mock-unreadable=1  1 saved offer cannot be read: it is left out of the list and counted in `unreadable` (the "One offer could not be read" notice); =0 turns it off
 */
import { delay, http, HttpResponse } from "msw";
import { isIcpComplete, type IcpVersion } from "@/lib/contracts/icp";
import { OFFER_GENERATIONS_PER_DAY } from "@/lib/contracts/offers";
import { analyze, bodyOf } from "@/lib/domain/icp-analysis";
import type { MockDb } from "./state";
import { saveMockDb } from "./state";

/** The server's own limit (`ICP_GENERATIONS_PER_DAY` in lib/server/services.ts, which a browser file cannot import). */
export const MOCK_READS_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Cr012Mock {
  /** When each website read started (ISO), failed ones included. */
  readsAt: string[];
  /** When each offer draft run started (ISO). */
  draftsAt: string[];
  failReads: boolean;
  delayMs: number;
  /** How many of the saved offers the page is told it cannot read (they are left out of the list). */
  unreadable: number;
  /**
   * Whether the daily limits refuse a request. On in the browser, where the boards' "limit reached" states must be reachable. Off in the node unit tests by
   * default: several older test files call the generate routes more than 5 or 10 times on one mock db, as the mock never had a limit. The counts still run.
   */
  enforce: boolean;
}
type Db = MockDb & { cr012?: Cr012Mock };

type Fail = (status: number, code: never, message: string, fields?: Record<string, string>) => Response;
type Guard = (adminOnly: boolean) => Response | null;

const READS_LIMIT_MESSAGE = "You have reached today's limit for reading your website. Please try again tomorrow, or adjust the ICP by hand.";
const DRAFTS_LIMIT_MESSAGE = "You have reached today's limit for making offers. Please try again tomorrow, or edit the offers you have.";

function state(db: Db): Cr012Mock {
  db.cr012 ??= { readsAt: [], draftsAt: [], failReads: false, delayMs: 0, unreadable: 0, enforce: typeof window !== "undefined" };
  return db.cr012;
}

/** A list of `n` timestamps one hour ago, so they stay inside the 24 hours for a while. */
const hourAgo = (n: number): string[] => Array.from({ length: Math.max(0, Math.min(n, 99)) }, () => new Date(Date.now() - 60 * 60 * 1000).toISOString());

/** Reads `?mock-reads`, `?mock-drafts`, `?mock-icp-fail` and `?mock-delay` from the address of the page (browser only). */
function applyFlags(db: Db): void {
  if (typeof window === "undefined") return;
  const q = new URLSearchParams(window.location.search);
  const s = state(db);
  const num = (k: string): number | null => {
    const raw = q.get(k);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const reads = num("mock-reads");
  if (reads !== null) s.readsAt = hourAgo(reads);
  const drafts = num("mock-drafts");
  if (drafts !== null) s.draftsAt = hourAgo(drafts);
  const wait = num("mock-delay");
  if (wait !== null) s.delayMs = wait;
  if (q.has("mock-icp-fail")) s.failReads = q.get("mock-icp-fail") !== "0";
  const unreadable = num("mock-unreadable");
  if (unreadable !== null) s.unreadable = Math.min(unreadable, 2);
  if (reads !== null || drafts !== null || wait !== null || unreadable !== null || q.has("mock-icp-fail")) saveMockDb();
}

const recent = (list: readonly string[]): string[] => list.filter((t) => Date.now() - new Date(t).getTime() < DAY_MS);

const isAdmin = (db: Db): boolean => db.roles.includes("admin");

/** An ICP version as the page receives it now: the saver's email and the analysis scored by the live code. */
function present(v: IcpVersion): IcpVersion {
  const email = v.created_by && v.created_by.includes("@") ? v.created_by : null;
  return { ...v, created_by_email: email, ...(v.analysis && v.profile ? { analysis: analyze(bodyOf(v)) } : {}) };
}

/** The offers the page shows: the version the offers were made for, with its selection (the same rules as the original handler). */
function offersState(db: Db) {
  const versions = [...db.icpVersions].sort((a, b) => b.version - a.version);
  const cur = versions.find(isIcpComplete) ?? null;
  const made = [...new Set(db.offers.map((o) => o.icp_version))].sort((a, b) => b - a);
  const useVersion = cur && made.includes(cur.version) ? cur.version : (made[0] ?? null);
  const all = db.offers.filter((o) => o.icp_version === useVersion);
  const unreadable = Math.min(state(db).unreadable, Math.max(0, all.length - 1));
  const offers = unreadable > 0 ? all.slice(0, all.length - unreadable) : all;
  return {
    ...(unreadable > 0 ? { unreadable } : {}),
    current_icp_version: cur?.version ?? null,
    icp_version: useVersion,
    offers,
    selected_offer_id: useVersion === null ? null : (db.offerSelections[useVersion]?.[0] ?? null),
    selected_offer_ids: useVersion === null ? [] : (db.offerSelections[useVersion] ?? []),
    stale: useVersion !== null && cur !== null && useVersion !== cur.version,
  };
}

export function icpCr012Handlers(db: Db, guard: Guard, fail: Fail) {
  return [
    http.get("*/api/icp", () => {
      const denied = guard(false);
      if (denied) return denied;
      applyFlags(db);
      const versions = [...db.icpVersions].sort((a, b) => b.version - a.version).map(present);
      const current = versions.find(isIcpComplete) ?? null;
      const newest = versions[0];
      const draft = newest && !isIcpComplete(newest) ? newest : null;
      return HttpResponse.json({ current, draft, versions, ...(isAdmin(db) ? { website_reads: { used: recent(state(db).readsAt).length, limit: MOCK_READS_PER_DAY } } : {}) });
    }),
    http.post("*/api/icp/generate", async ({ request }) => {
      if (guard(true)) return undefined; // the original handler answers 401 or 403
      applyFlags(db);
      const s = state(db);
      s.readsAt = recent(s.readsAt);
      if (s.enforce && s.readsAt.length >= MOCK_READS_PER_DAY) return fail(429, "RATE_LIMITED" as never, READS_LIMIT_MESSAGE); // a refused attempt writes nothing
      s.readsAt.push(new Date().toISOString());
      saveMockDb();
      const body = (await request.clone().json().catch(() => ({}))) as { website_url?: string };
      if (s.delayMs > 0) await delay(s.delayMs);
      if (s.failReads || (body.website_url ?? "").toLowerCase().includes("unreachable")) return fail(422, "SITE_NOT_READABLE" as never, "We could not read your website. Check the address, make sure it is public, and try again.");
      return undefined; // the original handler reads the sample website
    }),
    http.get("*/api/offers", () => {
      const denied = guard(false);
      if (denied) return denied;
      applyFlags(db);
      return HttpResponse.json({ ...offersState(db), ...(isAdmin(db) ? { drafts: { used: recent(state(db).draftsAt).length, limit: OFFER_GENERATIONS_PER_DAY } } : {}) });
    }),
    http.post("*/api/offers/generate", async () => {
      if (guard(true)) return undefined;
      applyFlags(db);
      const s = state(db);
      s.draftsAt = recent(s.draftsAt);
      if (s.enforce && s.draftsAt.length >= OFFER_GENERATIONS_PER_DAY) return fail(429, "RATE_LIMITED" as never, DRAFTS_LIMIT_MESSAGE);
      s.draftsAt.push(new Date().toISOString());
      saveMockDb();
      if (s.delayMs > 0) await delay(s.delayMs);
      return undefined; // the original handler makes the three offers
    }),
  ];
}
