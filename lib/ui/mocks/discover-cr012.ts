/**
 * Mock additions for the Find companies redesign (CR-012). Owner: WS-FE. Registered in handlers.ts with one line; the older mock stays in ./discovery.ts.
 *
 * 1. `POST /api/discovery/runs/:id/reachability` (the contact check). It had no mock handler, so the request reached the real route and answered 500 in
 *    mock builds. This one follows the server's own rules (discovery-service.ts): admin only, 409 once confirmed or when there is no shortlist, a company
 *    the client removed by hand stays removed, a company the earlier check removed is checked again, a company with no contact route (or whose page could not
 *    be read) is removed, routes are kinds only ("contact page", "email", "phone"). The routes are fixed by rank so every outcome can be seen.
 * 2. More `?mock-seed=` names, so every state of the board can be reached without clicking through a search (the five older seeds are unchanged):
 *      m4b-contact     a shortlist after the contact check (routes, "Removed by the contact check", the contact panel)
 *      m4b-signals     a shortlist whose search had the Expansion signal (the "Buying signal" pill and "signals: Expansion")
 *      m4b-searching   a search that started a moment ago and keeps running
 *      m4b-long        a search that started 4 minutes ago and keeps running ("This is taking longer than usual")
 *      m4b-few         a shortlist with 21 of 25 searches used (the warning bar and "Few searches left")
 *      m4b-cap         a shortlist with all 25 searches used
 *      m4b-confirmed   a confirmed shortlist (what happened to each company)
 *      m4b-stale-offer a shortlist made for another offer than the one now selected (the "out of date" card; `m4b-stale` changes the ICP, which also
 *                      clears the offer, so it shows "Choose an offer first" as before)
 */
import { delay, http, HttpResponse } from "msw";
import { DISCOVERY_RUNS_PER_DAY, type Candidate, type DiscoveryState, type FitItem } from "@/lib/contracts/discovery";
import { isIcpComplete, type IcpVersion } from "@/lib/contracts/icp";
import { buildMockCandidates, seedM4b } from "./discovery";
import { emptyDiscovery, saveMockDb, type MockDb } from "./state";

type Fail = (status: number, code: never, message: string, fields?: Record<string, string>) => Response;

const DAY_MS = 24 * 60 * 60 * 1000;

const currentVersion = (db: MockDb): IcpVersion | null => [...db.icpVersions].sort((a, b) => b.version - a.version).find(isIcpComplete) ?? null;
const selectedOfferId = (db: MockDb): string | null => {
  const cur = currentVersion(db);
  return cur ? (db.offerSelections[cur.version]?.[0] ?? null) : null;
};

/** What the contact check finds for the company at a rank: kinds only. `read: false` is a page that could not be read; `viaLlms` the text came from llms.txt. */
const OUTCOMES: { routes: string[]; read: boolean; viaLlms?: boolean }[] = [
  { routes: ["contact page", "email"], read: true, viaLlms: true },
  { routes: ["contact page"], read: true },
  { routes: ["phone"], read: true },
  { routes: ["contact page", "email", "phone"], read: true },
  { routes: [], read: true },
  { routes: [], read: false },
  { routes: ["email"], read: true },
  { routes: ["contact page", "phone"], read: true },
];

/** The contact row for one company, as the server stores it. Exported for tests. */
export function mockContactRow(rank: number): FitItem {
  const o = OUTCOMES[(rank - 1) % OUTCOMES.length];
  return { criterion: "contact", value: o.routes.join(", ") || (o.read ? "none found" : "page could not be read"), matched: o.routes.length > 0, via: o.viaLlms ? "llms" : "homepage" };
}

/**
 * The Laya estimate the mock gives for the company at a rank (owner request 2026-12-14: see the Laya score on the screen, with mock numbers for now). A page
 * that could not be read has none, as in the real check. The text matches the real row ("72% reachable (model estimate)") but says "mock estimate", so no one
 * takes a practice number for a model answer. Exported for tests.
 */
const MOCK_LAYA_PERCENT: (number | null)[] = [82, 64, 71, 90, 31, null, 58, 77];
export function mockLayaRow(rank: number): FitItem | null {
  const o = OUTCOMES[(rank - 1) % OUTCOMES.length];
  const p = MOCK_LAYA_PERCENT[(rank - 1) % MOCK_LAYA_PERCENT.length];
  if (!o.read || p === null) return null;
  return { criterion: "laya", value: `${p}% reachable (mock estimate)`, matched: p >= 50, via: o.viaLlms ? "llms" : "homepage" };
}

/** Applies the contact check to a shortlist, in place. Returns how many companies the check removed. Exported for the seed and tests. */
export function applyMockContactCheck(candidates: Candidate[]): number {
  let removed = 0;
  for (const c of candidates) {
    const removedByCheck = c.removed && c.fit.some((f) => f.criterion === "contact" && !f.matched);
    if (c.removed && !removedByCheck) continue; // removed by hand: stays removed
    const row = mockContactRow(c.rank);
    const laya = mockLayaRow(c.rank);
    c.fit = [...c.fit.filter((f) => f.criterion !== "contact" && f.criterion !== "laya"), row, ...(laya ? [laya] : [])];
    c.removed = !row.matched;
    if (c.removed) removed++;
  }
  return removed;
}

export function discoverCr012Handlers(db: MockDb, guard: (adminOnly: boolean) => Response | null, fail: Fail) {
  const d = () => (db.discovery ??= emptyDiscovery());
  const runsToday = () => d().startedAt.filter((t) => Date.now() - Date.parse(t) < DAY_MS).length;
  const isStale = () => {
    const run = d().run;
    const cur = currentVersion(db);
    return !!run && !!cur && (run.icp_version !== cur.version || (selectedOfferId(db) !== null && selectedOfferId(db) !== run.offer_id));
  };
  const state = (): DiscoveryState => ({ run: d().run, candidates: d().candidates, runs_today: runsToday(), runs_per_day: DISCOVERY_RUNS_PER_DAY, stale: isStale() });

  return [
    http.post("*/api/discovery/runs/:id/reachability", async ({ params }) => {
      const denied = guard(true);
      if (denied) return denied;
      const disc = d();
      if (!disc.run || disc.run.id !== params.id) return fail(404, "NOT_FOUND" as never, "We could not find that.");
      if (disc.run.status === "CONFIRMED") return fail(409, "CONFLICT" as never, "This shortlist was already confirmed, so it can no longer be changed.");
      if (disc.run.status !== "SHORTLISTED") return fail(409, "CONFLICT" as never, "There is no shortlist to check.");
      // A few seconds in the browser, so the "Checking contact routes…" state can be seen; none in tests.
      if (process.env.NODE_ENV !== "test") await delay(2500);
      applyMockContactCheck(disc.candidates);
      saveMockDb();
      return HttpResponse.json(state());
    }),
  ];
}

/** Seeds for the board's states. Starts from the older seeds, so `m4b`, `m4b-shortlist`, `m4b-empty`, `m4b-failed` and `m4b-stale` behave as before. */
export function seedDiscoverCr012(db: MockDb, seed: string): void {
  const own = ["m4b-contact", "m4b-signals", "m4b-searching", "m4b-long", "m4b-few", "m4b-cap", "m4b-confirmed", "m4b-stale-offer"];
  seedM4b(db, own.includes(seed) ? "m4b-shortlist" : seed);
  const disc = db.discovery;
  const run = disc.run;
  if (!run) return;
  const now = Date.now();

  if (seed === "m4b-contact") applyMockContactCheck(disc.candidates);

  if (seed === "m4b-stale-offer") {
    const other = db.offers.find((o) => o.id !== run.offer_id);
    const icp = currentVersion(db);
    if (other && icp) db.offerSelections[icp.version] = [other.id];
  }

  if (seed === "m4b-signals") {
    run.signals = ["expansion"];
    disc.candidates = buildMockCandidates(run.id, undefined, ["expansion"]);
  }

  if (seed === "m4b-searching" || seed === "m4b-long") {
    // The poll counter starts far below the finish line, so the search never ends while the page is open.
    run.status = "SEARCHING";
    run.queries = [];
    run.counts = { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 };
    run.created_at = new Date(now - (seed === "m4b-long" ? 4 * 60_000 : 20_000)).toISOString();
    disc.candidates = [];
    disc.polls = -1_000_000;
    disc.startedAt = [run.created_at];
  }

  if (seed === "m4b-few" || seed === "m4b-cap") {
    const used = seed === "m4b-cap" ? DISCOVERY_RUNS_PER_DAY : 21;
    disc.startedAt = Array.from({ length: used }, (_, i) => new Date(now - (i + 1) * 20 * 60_000).toISOString());
  }

  if (seed === "m4b-confirmed") {
    // Removed by the client: the last one. The others: added, added, already on the list, on the do-not-contact list, then added.
    const results: Candidate["gate_result"][] = ["ACCEPTED", "ACCEPTED", "DUPLICATE", "SUPPRESSED", "ACCEPTED", "ACCEPTED", "ACCEPTED", null];
    disc.candidates.forEach((c, i) => {
      c.removed = i === disc.candidates.length - 1;
      c.gate_result = c.removed ? null : results[i % results.length];
      c.research_started = c.gate_result === "ACCEPTED";
    });
    run.status = "CONFIRMED";
    run.confirmed_at = new Date(now - 60_000).toISOString();
  }
}
