import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { DISCOVERY_RUNS_PER_DAY, type DiscoveryCounts } from "@/lib/contracts/discovery";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { applyMockContactCheck, mockContactRow, mockLayaRow, seedDiscoverCr012 } from "./mocks/discover-cr012";
import { buildMockCandidates } from "./mocks/discovery";
import { contactSummary, discoverView, layaPercent, qualifiedLeadScore, runsLeft, shortlistQualifiedScore, startBlockReason } from "./discovery";
import {
  FEW_SEARCHES_FROM,
  activeCriteria,
  allowanceView,
  canBringBack,
  contactPanelNote,
  funnelSteps,
  funnelSummary,
  gateTone,
  removedLine,
  searchTermsText,
  startedAtText,
  visibleCriteria,
} from "./discover-cr012";

const counts = (over: Partial<DiscoveryCounts> = {}): DiscoveryCounts => ({
  raw: 40, not_a_company: 14, own_domain: 1, excluded: 2, no_quote: 11, duplicates_in_run: 4, shortlisted: 8, pages_read: 15, pages_failed: 2, weak_match: 5, ...over,
});

describe("allowanceView (Searches card)", () => {
  it("says used and left from the server's numbers, in Home's words", () => {
    const a = allowanceView({ runs_today: 3, runs_per_day: 25 });
    expect(a.usedText).toBe("3 of 25 searches used in the last 24 hours");
    expect(a.leftText).toBe("22 left.");
    expect(a.sentence).toBe("3 of 25 searches used in the last 24 hours. 22 left.");
    expect(a.tone).toBe("default");
    expect(a.warning).toBeNull();
  });
  it("turns to the warning from 20 of 25 used and says how many are left", () => {
    expect(allowanceView({ runs_today: FEW_SEARCHES_FROM - 1, runs_per_day: 25 }).tone).toBe("default");
    const a = allowanceView({ runs_today: FEW_SEARCHES_FROM, runs_per_day: 25 });
    expect(a.tone).toBe("warning");
    expect(a.warning).toBe("Few searches left: 5 of 25.");
    expect(allowanceView({ runs_today: 24, runs_per_day: 25 }).warning).toBe("Few searches left: 1 of 25.");
  });
  it("shows no 'few left' line at the cap (the block reason under the button says it) and never goes below 0 left", () => {
    const a = allowanceView({ runs_today: 25, runs_per_day: 25 });
    expect(a.tone).toBe("warning");
    expect(a.warning).toBeNull();
    expect(a.leftText).toBe("0 left.");
    expect(allowanceView({ runs_today: 27, runs_per_day: 25 }).left).toBe(0);
  });
});

describe("searchTermsText", () => {
  it("counts the search terms and names the signals", () => {
    expect(searchTermsText({ queries: ["a", "b", "c"].map((q) => ({ q, industry: "x", country: "GB" })) as never, signals: ["expansion"] })).toBe("3 search terms · signals: Expansion");
    expect(searchTermsText({ queries: [{ q: "a", industry: "x", country: "GB" }] as never, signals: [] })).toBe("1 search term");
  });
});

describe("funnelSteps", () => {
  it("groups the server's counts into the five steps and ends at the shortlist", () => {
    const { total, rows } = funnelSteps(counts());
    expect(total).toBe(45);
    expect(rows.map((r) => [r.label, r.count, r.removed])).toEqual([
      ["Search results", 45, null],
      ["Company websites", 30, 15],
      ["Not excluded", 28, 2],
      ["Showed a match", 12, 16],
      ["Shortlisted", 8, 4],
    ]);
    expect(rows[1].why).toBe("directories, job, news or own-site results removed");
    expect(rows[3].why).toBe("removed because they showed no match");
    expect(rows[4].why).toBe("duplicates merged");
  });
  it("leaves 'why' empty for a step that removed nothing, and counts what the server did not explain in the last step", () => {
    const { rows } = funnelSteps(counts({ raw: 60, excluded: 0, duplicates_in_run: 0 }));
    expect(rows[2].removed).toBe(0);
    expect(rows[2].why).toBeNull();
    expect(rows[4].why).toBe("not kept for other reasons");
    expect(rows[4].count).toBe(8);
  });
  it("has a spoken summary", () => {
    const { total, rows } = funnelSteps(counts());
    expect(funnelSummary(total, rows)).toBe("45 results looked at: Search results 45, Company websites 30, Not excluded 28, Showed a match 12, Shortlisted 8.");
  });
});

describe("criteria filter", () => {
  it("hides the Buying signal pill when the search had no signals (C1)", () => {
    expect(visibleCriteria({ signals: [] }).map((f) => f.key)).not.toContain("signal");
    expect(visibleCriteria({ signals: ["expansion"] }).map((f) => f.key)).toContain("signal");
    expect(visibleCriteria(null).map((f) => f.key)).not.toContain("signal");
  });
  it("drops a ticked pill that is no longer shown", () => {
    expect(activeCriteria(["industry", "signal"], { signals: [] })).toEqual(["industry"]);
    expect(activeCriteria(["industry", "signal"], { signals: ["hiring"] })).toEqual(["industry", "signal"]);
  });
});

describe("gateTone, removedLine, startedAtText", () => {
  it("never leaves a result without a tone", () => {
    expect(gateTone("ACCEPTED")).toBe("ok");
    expect(gateTone("ON_HOLD")).toBe("warn");
    for (const r of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "REJECTED_INVALID"]) expect(gateTone(r)).toBe("danger");
    expect(gateTone("DUPLICATE")).toBe("neutral");
    expect(gateTone(null)).toBe("neutral");
  });
  it("says what the removed number counts (X1)", () => {
    expect(removedLine(4)).toBe("Removed: 4");
  });
  it("shows the start time as HH:mm, and nothing for a time that cannot be read (E1)", () => {
    expect(startedAtText("2026-12-09T08:55:00.000Z")).toMatch(/^\d{2}:\d{2}$/);
    expect(startedAtText(null)).toBe("");
    expect(startedAtText("not a time")).toBe("");
  });
});

describe("contact panel text (T1)", () => {
  it("offers 'bring them back' only to an admin on a waiting shortlist", () => {
    expect(canBringBack(true, "shortlist")).toBe(true);
    expect(canBringBack(false, "shortlist")).toBe(false);
    expect(canBringBack(true, "confirmed")).toBe(false);
    expect(canBringBack(true, "stale")).toBe(false);
  });
  it("says how many were removed and how many were not confirmed", () => {
    expect(contactPanelNote(0, 0, true)).toBe("Each one shows a contact page, a company email or a phone number on its own site.");
    expect(contactPanelNote(2, 0, true)).toBe(
      "Each one shows a contact page, a company email or a phone number on its own site. 2 without a confirmed route were removed (you can bring them back below).",
    );
    expect(contactPanelNote(1, 3, false)).toBe(
      "Each one shows a contact page, a company email or a phone number on its own site. 1 without a confirmed route was removed. 3 still on the list had no route confirmed.",
    );
  });
});

describe("the mock contact check", () => {
  it("fixes the outcome by rank, with routes as kinds only", () => {
    expect(mockContactRow(1)).toMatchObject({ criterion: "contact", value: "contact page, email", matched: true, via: "llms" });
    expect(mockContactRow(5)).toMatchObject({ value: "none found", matched: false });
    expect(mockContactRow(6)).toMatchObject({ value: "page could not be read", matched: false });
    expect(mockContactRow(9)).toMatchObject({ value: "contact page, email", matched: true });
  });
  it("removes companies with no route, keeps a company you removed by hand removed, and checks an earlier removal again", () => {
    const list = buildMockCandidates("r1");
    list[0].removed = true; // removed by hand: rank 1 would pass the check, but stays removed
    const removed = applyMockContactCheck(list);
    expect(list[0].removed).toBe(true);
    expect(list[0].fit.some((f) => f.criterion === "contact")).toBe(false);
    expect(removed).toBe(list.filter((c) => c.removed).length - 1);
    const byCheck = list.find((c) => c.removed && c.fit.some((f) => f.criterion === "contact"))!;
    expect(byCheck.rank).toBeGreaterThan(1);
    // a second check runs again on the companies the first one removed, and gives the same answer
    const again = applyMockContactCheck(list);
    expect(again).toBe(removed);
    expect(contactSummary(list).checked).toBeGreaterThan(0);
  });
});

describe("the mock Laya estimate and the qualified lead score (owner request 2026-12-14)", () => {
  it("gives each read company a labelled mock estimate by rank, and none for a page that could not be read", () => {
    expect(mockLayaRow(1)).toEqual({ criterion: "laya", value: "82% reachable (mock estimate)", matched: true, via: "llms" });
    expect(mockLayaRow(5)).toMatchObject({ value: "31% reachable (mock estimate)", matched: false });
    expect(mockLayaRow(6)).toBeNull(); // the page could not be read: no estimate, as in the real check
    expect(mockLayaRow(9)).toMatchObject({ value: "82% reachable (mock estimate)" });
  });
  it("adds the estimate to the contact check, and again on a second check without doubling it", () => {
    const list = buildMockCandidates("r1");
    applyMockContactCheck(list);
    applyMockContactCheck(list);
    for (const c of list) expect(c.fit.filter((f) => f.criterion === "laya").length).toBeLessThanOrEqual(1);
    expect(list.find((c) => c.rank === 1)!.fit.filter((f) => f.criterion === "laya")).toHaveLength(1);
    expect(list.find((c) => c.rank === 6)!.fit.some((f) => f.criterion === "laya")).toBe(false);
  });
  it("reads the percentage from the estimate row and nothing else", () => {
    expect(layaPercent({ fit: [{ criterion: "laya", value: "72% reachable (model estimate)", matched: true, via: "homepage" }] })).toBe(72);
    expect(layaPercent({ fit: [{ criterion: "laya", value: "72% reachable (mock estimate)", matched: true, via: "homepage" }] })).toBe(72);
    expect(layaPercent({ fit: [{ criterion: "laya", value: "very reachable", matched: true, via: "homepage" }] })).toBeNull();
    expect(layaPercent({ fit: [{ criterion: "laya", value: "150% reachable", matched: true, via: "homepage" }] })).toBeNull();
    expect(layaPercent({ fit: [{ criterion: "contact", value: "email", matched: true, via: "homepage" }] })).toBeNull();
  });
  it("the overall score is the share of criteria matched times the chance it can be reached; none without an estimate", () => {
    const laya = (p: number) => ({ criterion: "laya" as const, value: `${p}% reachable (mock estimate)`, matched: p >= 50, via: "homepage" as const });
    expect(qualifiedLeadScore({ fit: [laya(80)], fit_score: 0.75 })).toEqual({ score: 60, fit: 75, reachable: 80 });
    expect(qualifiedLeadScore({ fit: [laya(100)], fit_score: 1 })).toEqual({ score: 100, fit: 100, reachable: 100 });
    expect(qualifiedLeadScore({ fit: [laya(0)], fit_score: 1 })).toEqual({ score: 0, fit: 100, reachable: 0 });
    expect(qualifiedLeadScore({ fit: [], fit_score: 0.9 })).toBeNull();
  });
  it("the shortlist score averages the kept companies that have a score, and skips removed ones", () => {
    const row = (p: number) => ({ criterion: "laya" as const, value: `${p}% reachable (mock estimate)`, matched: true, via: "homepage" as const });
    const list = [
      { fit: [row(80)], fit_score: 1, removed: false }, // 80
      { fit: [row(60)], fit_score: 0.5, removed: false }, // 30
      { fit: [row(90)], fit_score: 1, removed: true }, // removed: not counted
      { fit: [], fit_score: 1, removed: false }, // no estimate: not counted, but kept
    ];
    expect(shortlistQualifiedScore(list)).toEqual({ score: 55, scored: 2, kept: 3 });
    expect(shortlistQualifiedScore([{ fit: [], fit_score: 1, removed: false }])).toBeNull();
    expect(shortlistQualifiedScore([])).toBeNull();
  });
});

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
});

describe("POST /api/discovery/runs/{id}/reachability (mock)", () => {
  it("runs the contact check on a waiting shortlist and returns the new state", async () => {
    seedDiscoverCr012(db, "m4b-shortlist");
    const before = await api.getDiscovery();
    const state = await api.checkReachability(before.run!.id);
    expect(state.candidates.some((c) => c.removed)).toBe(true);
    expect(state.candidates.every((c) => c.fit.some((f) => f.criterion === "contact"))).toBe(true);
    expect(discoverView(state, true)).toBe("shortlist");
  });
  it("is for admins only", async () => {
    seedDiscoverCr012(db, "m4b-shortlist");
    const run = (await api.getDiscovery()).run!;
    db.roles = ["researcher"];
    await expect(api.checkReachability(run.id)).rejects.toMatchObject({ status: 403 });
  });
  it("answers 404 for another run, and 409 when there is no shortlist or it was confirmed", async () => {
    seedDiscoverCr012(db, "m4b-shortlist");
    const run = (await api.getDiscovery()).run!;
    await expect(api.checkReachability("disc_other")).rejects.toMatchObject({ status: 404 });
    await api.confirmDiscovery(run.id);
    await expect(api.checkReachability(run.id)).rejects.toMatchObject({ status: 409, message: "This shortlist was already confirmed, so it can no longer be changed." });
    seedDiscoverCr012(db, "m4b-searching");
    const searching = (await api.getDiscovery()).run!;
    await expect(api.checkReachability(searching.id)).rejects.toMatchObject({ status: 409, message: "There is no shortlist to check." });
  });
});

describe("the new mock seeds", () => {
  it("m4b-contact starts with the contact check done", async () => {
    seedDiscoverCr012(db, "m4b-contact");
    const s = await api.getDiscovery();
    expect(contactSummary(s.candidates).checked).toBe(s.candidates.length);
    expect(s.candidates.some((c) => c.removed)).toBe(true);
  });
  it("m4b-signals has a search with the Expansion signal and a signal row on the companies", async () => {
    seedDiscoverCr012(db, "m4b-signals");
    const s = await api.getDiscovery();
    expect(s.run!.signals).toEqual(["expansion"]);
    expect(s.candidates.some((c) => c.fit.some((f) => f.criterion === "signal"))).toBe(true);
  });
  it("m4b-searching and m4b-long keep searching, the long one for 4 minutes", async () => {
    seedDiscoverCr012(db, "m4b-searching");
    for (let i = 0; i < 5; i++) expect(discoverView(await api.getDiscovery(), true)).toBe("searching");
    seedDiscoverCr012(db, "m4b-long");
    const s = await api.getDiscovery();
    expect(Date.now() - Date.parse(s.run!.created_at)).toBeGreaterThan(3 * 60_000);
    expect(discoverView(s, true)).toBe("searching");
  });
  it("m4b-few has 21 of 25 searches used and m4b-cap has all of them, so the button is blocked", async () => {
    seedDiscoverCr012(db, "m4b-few");
    const few = await api.getDiscovery();
    expect([few.runs_today, few.runs_per_day]).toEqual([21, DISCOVERY_RUNS_PER_DAY]);
    expect(runsLeft(few)).toBe(4);
    expect(startBlockReason({ isAdmin: true, state: few, busy: false })).toBeNull();
    seedDiscoverCr012(db, "m4b-cap");
    const cap = await api.getDiscovery();
    expect(cap.runs_today).toBe(DISCOVERY_RUNS_PER_DAY);
    expect(startBlockReason({ isAdmin: true, state: cap, busy: false })).not.toBeNull();
  });
  it("m4b-confirmed is a confirmed shortlist with a result for each company", async () => {
    seedDiscoverCr012(db, "m4b-confirmed");
    const s = await api.getDiscovery();
    expect(discoverView(s, true)).toBe("confirmed");
    expect(s.candidates.filter((c) => c.removed).length).toBe(1);
    expect(new Set(s.candidates.filter((c) => !c.removed).map((c) => c.gate_result)).size).toBeGreaterThan(2);
  });
  it("m4b-stale-offer is out of date while the offer is still selected (the stale card, not 'Choose an offer first')", async () => {
    seedDiscoverCr012(db, "m4b-stale-offer");
    const s = await api.getDiscovery();
    expect(s.stale).toBe(true);
    expect(discoverView(s, true)).toBe("stale");
  });
  it("the five older seeds are unchanged", async () => {
    seedDiscoverCr012(db, "m4b");
    expect(discoverView(await api.getDiscovery(), true)).toBe("ready");
    seedDiscoverCr012(db, "m4b-shortlist");
    expect(discoverView(await api.getDiscovery(), true)).toBe("shortlist");
    seedDiscoverCr012(db, "m4b-stale");
    expect((await api.getDiscovery()).stale).toBe(true);
    seedDiscoverCr012(db, "m4b-empty");
    expect(db.discovery.scenario).toBe("empty");
    seedDiscoverCr012(db, "m4b-failed");
    expect(db.discovery.scenario).toBe("failed");
  });
});
