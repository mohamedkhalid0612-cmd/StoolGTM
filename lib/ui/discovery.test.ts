import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { Candidate, ConfirmShortlistResponse, DISCOVERY_RUNS_PER_DAY, DiscoveryState, SHORTLIST_SIZE } from "@/lib/contracts/discovery";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4b } from "./mocks/discovery";
import {
  CAP_MESSAGE,
  confirmOutcome,
  countsLines,
  discoverView,
  fitChips,
  fitCountText,
  gateResultLabel,
  keptCount,
  pollDelayMs,
  previewQueries,
  removalReason,
  researchStartedText,
  runsLeft,
  safeHttpUrl,
  searchFunnel,
  contactSummary,
  sourceHost,
  startBlockReason,
} from "./discovery";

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
  seedM4b(db, "m4b");
});

const cand = (over: Partial<Candidate> = {}): Candidate => ({
  id: "c1", run_id: "r1", rank: 1, name: "Acme", domain: "acme.example", country: "GB", source_url: "https://acme.example/about", quote: "Acme is a logistics firm in the UK.",
  fit: [{ criterion: "industry", value: "Logistics", matched: true }, { criterion: "country", value: "GB", matched: false }],
  fit_score: 0.5, matched_count: 1, checked_count: 2, removed: false, gate_result: null, company_id: null, research_started: false, ...over,
});

describe("safeHttpUrl and sourceHost", () => {
  it("accepts http and https only", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("  http://example.com ")).toBe("http://example.com/");
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "ftp://example.com", "//example.com", "example.com", "", "https://", "https://user:pw@example.com/", "vbscript:x"]) {
      expect(safeHttpUrl(bad), bad).toBeNull();
    }
  });
  it("shows the host without www, and nothing for an unsafe link", () => {
    expect(sourceHost("https://www.acme.example/about")).toBe("acme.example");
    expect(sourceHost("javascript:alert(1)")).toBeNull();
  });
});

describe("discoverView", () => {
  const base: DiscoveryState = { run: null, candidates: [], runs_today: 0, runs_per_day: DISCOVERY_RUNS_PER_DAY, stale: false };
  const run = (status: "SEARCHING" | "SHORTLISTED" | "CONFIRMED" | "FAILED") => ({ id: "r1", icp_version: 1, offer_id: "o", status, queries: [], counts: { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 }, message: null, created_at: "", confirmed_at: null });
  it("loading, not ready and ready", () => {
    expect(discoverView(null, true)).toBe("loading");
    expect(discoverView(base, false)).toBe("not_ready");
    expect(discoverView(base, true)).toBe("ready");
  });
  it("follows the run", () => {
    expect(discoverView({ ...base, run: run("SEARCHING") }, true)).toBe("searching");
    expect(discoverView({ ...base, run: run("FAILED") }, true)).toBe("failed");
    expect(discoverView({ ...base, run: run("SHORTLISTED") }, true)).toBe("empty");
    expect(discoverView({ ...base, run: run("SHORTLISTED"), candidates: [cand()] }, true)).toBe("shortlist");
    expect(discoverView({ ...base, run: run("CONFIRMED"), candidates: [cand()] }, true)).toBe("confirmed");
  });
  it("a stale shortlist is stale (and needs an offer to be replaced); a confirmed one stays confirmed", () => {
    expect(discoverView({ ...base, run: run("SHORTLISTED"), candidates: [cand()], stale: true }, true)).toBe("stale");
    expect(discoverView({ ...base, run: run("SHORTLISTED"), candidates: [cand()], stale: true }, false)).toBe("not_ready");
    expect(discoverView({ ...base, run: run("CONFIRMED"), candidates: [cand()], stale: true }, true)).toBe("confirmed");
  });
});

describe("cap and start button", () => {
  it("counts what is left and explains why the button is off", () => {
    expect(runsLeft({ runs_today: 1, runs_per_day: 25 })).toBe(24);
    expect(runsLeft({ runs_today: 30, runs_per_day: 25 })).toBe(0);
    const state = { runs_today: 25, runs_per_day: 25 as const };
    expect(startBlockReason({ isAdmin: true, state, busy: false })).toBe(CAP_MESSAGE);
    expect(startBlockReason({ isAdmin: false, state: { runs_today: 0, runs_per_day: 25 }, busy: false })).toMatch(/admin/);
    expect(startBlockReason({ isAdmin: true, state: { runs_today: 0, runs_per_day: 25 }, busy: true })).toMatch(/already running/);
    expect(startBlockReason({ isAdmin: true, state: { runs_today: 2, runs_per_day: 25 }, busy: false })).toBeNull();
  });
});

describe("fit chips and counts", () => {
  it("one chip per criterion with plain text and the counts the server gave", () => {
    const chips = fitChips(cand());
    expect(chips.map((c) => c.label)).toEqual(["Industry matched", "Country not matched"]);
    expect(fitCountText(cand())).toBe("1 of 2 criteria matched");
    expect(fitCountText(cand({ checked_count: 1 }))).toBe("1 of 1 criterion matched");
  });
  it("counts the companies that stay", () => {
    expect(keptCount([{ removed: false }, { removed: true }, { removed: false }])).toBe(2);
  });
  it("describes the filters in words and leaves zeros out", () => {
    const lines = countsLines({ raw: 40, not_a_company: 14, own_domain: 0, excluded: 1, no_quote: 11, duplicates_in_run: 0, shortlisted: 8 });
    expect(lines[0]).toBe("40 results looked at");
    expect(lines.join("|")).toMatch(/14 directories/);
    expect(lines.join("|")).toMatch(/1 company removed because they match an exclusion/);
    expect(lines.join("|")).not.toMatch(/own website/);
    expect(lines.at(-1)).toBe("8 companies on the shortlist");
  });
  it("groups the counts for the bar so the parts add up to the total", () => {
    const f = searchFunnel({ raw: 60, not_a_company: 12, own_domain: 2, excluded: 0, no_quote: 15, duplicates_in_run: 4, shortlisted: 23, weak_match: 4 });
    expect(f.total).toBe(60);
    expect(f.parts.map((p) => p.key)).toEqual(["sites", "no_match", "duplicates", "shortlisted"]);
    expect(f.parts.find((p) => p.key === "sites")?.count).toBe(14);
    expect(f.parts.reduce((n, p) => n + p.count, 0)).toBe(60);
  });
  it("shows what no reason covers as other, and never shrinks below the parts", () => {
    const gap = searchFunnel({ raw: 50, not_a_company: 10, own_domain: 0, excluded: 0, no_quote: 5, duplicates_in_run: 0, shortlisted: 25 });
    expect(gap.parts.find((p) => p.key === "other")?.count).toBe(10);
    const over = searchFunnel({ raw: 5, not_a_company: 3, own_domain: 0, excluded: 0, no_quote: 3, duplicates_in_run: 0, shortlisted: 2 });
    expect(over.total).toBe(8);
  });
});

describe("confirm outcome", () => {
  it("counts by gate result, ignores removed companies, orders the results", () => {
    const out = confirmOutcome([
      { removed: false, gate_result: "DUPLICATE", research_started: false },
      { removed: false, gate_result: "ACCEPTED", research_started: true },
      { removed: false, gate_result: "ACCEPTED", research_started: true },
      { removed: true, gate_result: null, research_started: false },
      { removed: false, gate_result: "BLOCKED_EXISTING_CLIENT", research_started: false },
    ]);
    expect(out.results.map((r) => [r.result, r.count])).toEqual([["ACCEPTED", 2], ["DUPLICATE", 1], ["BLOCKED_EXISTING_CLIENT", 1]]);
    expect(out.researchStarted).toBe(2);
    expect(out.removed).toBe(1);
    expect(gateResultLabel("SUPPRESSED")).toMatch(/do-not-contact/);
    expect(gateResultLabel(null)).toBe("Not processed");
    expect(researchStartedText(0)).toMatch(/not started/);
    expect(researchStartedText(1)).toBe("Research started for 1 company.");
  });
});

describe("previewQueries", () => {
  it("is empty without industries or countries", () => {
    expect(previewQueries({ industries: [], countries: ["GB"] })).toEqual([]);
    expect(previewQueries({ industries: ["Logistics"], countries: [] })).toEqual([]);
  });
  it("uses one industry and one country each, at most 4, with every industry and country before repeats", () => {
    const q = previewQueries({ industries: ["Logistics", "Retail", "Freight firms"], countries: ["GB", "IE"] });
    expect(q).toHaveLength(4);
    expect(new Set(q.map((x) => `${x.industry}|${x.country}`)).size).toBe(4);
    expect(new Set(q.slice(0, 3).map((x) => x.industry)).size).toBe(3);
    expect(q[0].text).toBe("Logistics companies in United Kingdom");
    expect(q.map((x) => x.country)).toContain("IE");
  });
  it("never invents pairs: one industry, two countries gives two searches", () => {
    expect(previewQueries({ industries: ["Dental clinics"], countries: ["GB", "US"] }).map((x) => x.country)).toEqual(["GB", "US"]);
  });
});

describe("pollDelayMs", () => {
  it("starts quick and gets calmer", () => {
    expect(pollDelayMs(0)).toBeLessThan(pollDelayMs(10));
    expect(pollDelayMs(10)).toBeLessThan(pollDelayMs(50));
  });
});

describe("mock discovery routes follow the contract", () => {
  it("starts with no run, then searches, then shows a valid shortlist", async () => {
    const empty = await api.getDiscovery();
    expect(empty.run).toBeNull();
    expect(empty.runs_today).toBe(0);
    await api.startDiscovery();
    expect((await api.getDiscovery()).run?.status).toBe("SEARCHING");
    const done = await api.getDiscovery();
    expect(done.run?.status).toBe("SHORTLISTED");
    expect(DiscoveryState.safeParse(done).success).toBe(true);
    expect(done.candidates.length).toBeLessThanOrEqual(SHORTLIST_SIZE);
    for (const c of done.candidates) expect(Candidate.safeParse(c).success).toBe(true);
    expect(done.candidates.map((c) => c.rank)).toEqual(done.candidates.map((_, i) => i + 1));
  });

  it("is refused without a selected offer (409) and at the daily cap", async () => {
    db.offerSelections = {};
    await expect(api.startDiscovery()).rejects.toMatchObject({ status: 409, message: "Choose an offer first" });
    seedM4b(db, "m4b");
    for (let i = 0; i < DISCOVERY_RUNS_PER_DAY; i++) {
      await api.startDiscovery();
      await api.getDiscovery();
      await api.getDiscovery();
    }
    await expect(api.startDiscovery()).rejects.toMatchObject({ status: 429, message: CAP_MESSAGE });
    expect((await api.getDiscovery()).runs_today).toBe(DISCOVERY_RUNS_PER_DAY);
  });

  it("only admins start, remove or confirm", async () => {
    db.roles = ["reviewer"];
    await expect(api.startDiscovery()).rejects.toMatchObject({ status: 403 });
    await expect(api.confirmDiscovery("disc_1")).rejects.toMatchObject({ status: 403 });
  });

  it("remove and bring back; nothing is created or researched before the confirmation; removed companies never are", async () => {
    seedM4b(db, "m4b-shortlist");
    const before = db.companies.length;
    const s = await api.getDiscovery();
    const run = s.run!;
    await api.setCandidateRemoved(run.id, s.candidates[0].id, true);
    await api.setCandidateRemoved(run.id, s.candidates[1].id, true);
    await api.setCandidateRemoved(run.id, s.candidates[1].id, false);
    expect(db.companies.length).toBe(before);
    const after = await api.getDiscovery();
    expect(after.candidates.filter((c) => c.removed).map((c) => c.id)).toEqual([s.candidates[0].id]);

    const res = await api.confirmDiscovery(run.id);
    expect(ConfirmShortlistResponse.safeParse(res).success).toBe(true);
    expect(res.run.status).toBe("CONFIRMED");
    const removed = res.candidates.find((c) => c.id === s.candidates[0].id)!;
    expect(removed.gate_result).toBeNull();
    expect(removed.research_started).toBe(false);
    expect(db.companies.some((c) => c.domain === removed.domain)).toBe(false);
    // The existing client on the list is stopped by the gates, accepted ones start research and carry the discovery source.
    expect(res.candidates.find((c) => c.domain === "castlehaulage.example")?.gate_result).toBe("BLOCKED_EXISTING_CLIENT");
    expect(res.research_started).toBeGreaterThan(0);
    expect(db.companies.find((c) => c.domain === "northline.example")?.source_of_record).toBe("discovery: https://www.northline.example/who-we-are");
  });

  it("a second confirm answers the same and creates nothing twice; a stale shortlist cannot be confirmed", async () => {
    seedM4b(db, "m4b-shortlist");
    const run = (await api.getDiscovery()).run!;
    const first = await api.confirmDiscovery(run.id);
    const count = db.companies.length;
    const second = await api.confirmDiscovery(run.id);
    expect(second.research_started).toBe(first.research_started);
    expect(db.companies.length).toBe(count);

    seedM4b(db, "m4b-stale");
    const stale = await api.getDiscovery();
    expect(stale.stale).toBe(true);
    await expect(api.confirmDiscovery(stale.run!.id)).rejects.toMatchObject({ status: 409, message: "This shortlist is out of date. Find companies again." });
  });

  it("the empty and failed scenarios end the search plainly", async () => {
    seedM4b(db, "m4b-empty");
    await api.startDiscovery();
    await api.getDiscovery();
    const empty = await api.getDiscovery();
    expect(discoverView(empty, true)).toBe("empty");
    seedM4b(db, "m4b-failed");
    await api.startDiscovery();
    await api.getDiscovery();
    const failed = await api.getDiscovery();
    expect(discoverView(failed, true)).toBe("failed");
    expect(failed.run?.message).toBeTruthy();
  });
});

describe("removalReason (CR-009)", () => {
  const f = (criterion: "contact" | "laya", value: string, matched: boolean) => ({ criterion, value, matched, via: "homepage" as const });
  it("says why the contact check removed a company, with the Laya estimate as information only", () => {
    expect(removalReason({ removed: false, fit: [f("contact", "none found", false)] })).toBeNull();
    expect(removalReason({ removed: true, fit: [f("contact", "none found", false), f("laya", "12% reachable (model estimate)", false)] })).toBe(
      "Removed by the contact check: no contact page, company email or phone was found on its homepage or contact page. 12% reachable (model estimate): shown for information, it did not decide.",
    );
    expect(removalReason({ removed: true, fit: [f("contact", "page could not be read", false)] })).toMatch(/could not be read/);
  });
  it("a company removed by the client, or one that had a contact route, is 'Removed by you'", () => {
    expect(removalReason({ removed: true, fit: [] })).toBe("Removed by you.");
    expect(removalReason({ removed: true, fit: [f("contact", "email", true)] })).toBe("Removed by you.");
  });
});
describe("contactSummary (the contact panel)", () => {
  const withContact = (id: string, value: string, matched: boolean, over: Partial<Candidate> = {}) =>
    cand({ id, name: id, fit: [{ criterion: "contact", value, matched, via: "homepage" }, { criterion: "laya", value: "61% reachable (model estimate)", matched: true }], ...over });
  it("lists the companies that can be contacted and counts the rest", () => {
    const s = contactSummary([
      withContact("a", "email, phone", true),
      withContact("b", "contact page", true, { removed: true }),
      withContact("c", "none found", false),
      withContact("d", "page could not be read", false, { removed: true }),
      cand({ id: "e" }),
    ]);
    expect(s).toMatchObject({ checked: 4, unconfirmed: 1, removed: 2 });
    expect(s.reachable).toEqual([{ id: "a", name: "a", domain: "acme.example", routes: "email, phone", laya: "61% reachable (model estimate)", viaLlms: false }]);
  });
  it("has nothing checked when no company has a contact row", () => {
    expect(contactSummary([cand()]).checked).toBe(0);
  });
});
