import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { MIN_MATCHED_CRITERIA } from "@/lib/contracts/discovery";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4b } from "./mocks/discovery";
import { CRITERIA_FILTERS, criterionCounts, emptyAdvice, filterCandidates, fitChips, homepageLine, shortlistStrengthLine } from "./discovery";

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

describe("where a match was seen", () => {
  it("matched criteria say where, unmatched ones say nothing", () => {
    const chips = fitChips({
      fit: [
        { criterion: "industry", value: "Logistics", matched: true, via: "snippet" },
        { criterion: "niche", value: "Logistics", matched: true, via: "homepage" },
        { criterion: "country", value: "GB", matched: true },
        { criterion: "size", value: "20 to 250", matched: false, via: "homepage" },
      ],
    });
    expect(chips.map((c) => c.seen)).toEqual(["seen in the search result", "seen on their homepage", "seen in the search result", null]);
  });
  it("two signals do not share a key", () => {
    const keys = fitChips({ fit: [{ criterion: "signal", value: "Hiring", matched: true }, { criterion: "signal", value: "Expansion", matched: false }] }).map((c) => c.key);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("homepage lines use only the numbers the server returned", () => {
  it("says what was read, left out and unreadable", () => {
    expect(homepageLine({ pages_read: 15, weak_match: 9, pages_failed: 2 })).toBe("We read 15 homepages. 9 companies were left out because they matched none of your criteria. 2 homepages could not be read.");
    expect(homepageLine({ pages_read: 1, weak_match: 1 })).toBe("We read 1 homepage. 1 company was left out because it matched none of your criteria.");
    expect(homepageLine({})).toBe("");
    expect(homepageLine({ pages_read: 0, weak_match: 0, pages_failed: 0 })).toBe("");
  });
  it("an empty result caused by weak matches asks for a more specific niche or size range", () => {
    expect(emptyAdvice({ weak_match: 12 })).toMatch(/more specific niche or a different company size range/);
    expect(emptyAdvice({})).toMatch(/more industries or countries/);
  });
});

describe("mock shortlist", () => {
  it("every company matches at least 3 criteria and the run carries the homepage counts", async () => {
    await api.startDiscovery();
    await api.getDiscovery();
    const s = await api.getDiscovery();
    expect(s.candidates.length).toBeGreaterThan(0);
    for (const c of s.candidates) expect(c.matched_count, c.name).toBeGreaterThanOrEqual(MIN_MATCHED_CRITERIA);
    expect(s.run?.counts.pages_read).toBeGreaterThan(0);
    expect(s.run?.counts.weak_match).toBeGreaterThan(0);
  });
  it("the empty scenario is caused by weak matches", async () => {
    seedM4b(db, "m4b-empty");
    await api.startDiscovery();
    await api.getDiscovery();
    const s = await api.getDiscovery();
    expect(s.candidates).toHaveLength(0);
    expect(s.run?.counts.weak_match).toBeGreaterThan(0);
  });
});

describe("the criteria filter (view only)", () => {
  const row = (criterion: "industry" | "niche" | "country" | "size" | "signal", matched: boolean) => ({ criterion, value: "x", matched });
  const a = { id: "a", fit: [row("industry", true), row("country", true), row("size", true)] };
  const b = { id: "b", fit: [row("industry", true), row("country", false), row("niche", true)] };
  const c = { id: "c", fit: [row("country", true)] };
  it("has the five criteria of the ICP", () => {
    expect(CRITERIA_FILTERS.map((f) => f.key)).toEqual(["industry", "niche", "country", "size", "signal"]);
  });
  it("an empty selection shows all; several criteria must all match; an absent or unmatched row does not count", () => {
    const list = [a, b, c];
    expect(filterCandidates(list, []).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(filterCandidates(list, ["industry"]).map((x) => x.id)).toEqual(["a", "b"]);
    expect(filterCandidates(list, ["industry", "country"]).map((x) => x.id)).toEqual(["a"]);
    expect(filterCandidates(list, ["size", "niche"])).toEqual([]);
    expect(criterionCounts(list)).toEqual({ industry: 2, niche: 1, country: 2, size: 1, signal: 0 });
  });
  it("the line counts kept companies only", () => {
    expect(shortlistStrengthLine([{ removed: false }, { removed: false }, { removed: true }])).toMatch(/^2 companies match at least one of your criteria/);
  });
});

describe("funnelParts (the What was searched infographic)", () => {
  it("adds up the removals from the counts", async () => {
    const { funnelParts } = await import("./discovery");
    expect(funnelParts({ raw: 60, not_a_company: 12, own_domain: 1, excluded: 1, no_quote: 17, duplicates_in_run: 4, shortlisted: 23, weak_match: 2 })).toEqual({ looked: 60, sites: 14, noMatch: 19, duplicates: 4, shortlisted: 23 });
  });
});
