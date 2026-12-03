import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { MIN_MATCHED_CRITERIA } from "@/lib/contracts/discovery";
import { api, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM4b } from "./mocks/discovery";
import { STRONG_MATCH_LINE, emptyAdvice, fitChips, homepageLine, isStrongMatch, shortlistStrengthLine } from "./discovery";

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
    expect(STRONG_MATCH_LINE).toBe(`Strong matches match at least ${MIN_MATCHED_CRITERIA} of your criteria and show a contact route.`);
    expect(homepageLine({ pages_read: 15, weak_match: 9, pages_failed: 2 })).toBe("We read 15 homepages. 9 companies were left out because they matched fewer than 3 criteria. 2 homepages could not be read.");
    expect(homepageLine({ pages_read: 1, weak_match: 1 })).toBe("We read 1 homepage. 1 company was left out because it matched fewer than 3 criteria.");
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

describe("strong and partial matches", () => {
  const f = (matched: boolean) => ({ criterion: "contact" as const, value: "x", matched });
  it("a strong match has 3 criteria and no failed contact check; older shortlists are judged on criteria", () => {
    expect(isStrongMatch({ matched_count: 3, fit: [f(true)] })).toBe(true);
    expect(isStrongMatch({ matched_count: 3, fit: [f(false)] })).toBe(false);
    expect(isStrongMatch({ matched_count: 2, fit: [f(true)] })).toBe(false);
    expect(isStrongMatch({ matched_count: 3, fit: [] })).toBe(true);
  });
  it("the line counts kept companies only", () => {
    const list = [{ matched_count: 3, fit: [f(true)], removed: false }, { matched_count: 1, fit: [f(true)], removed: false }, { matched_count: 1, fit: [], removed: true }];
    expect(shortlistStrengthLine(list)).toMatch(/^1 strong match .* and 1 partial match, marked/);
    expect(shortlistStrengthLine([list[0]!])).toMatch(/^Every company below is a strong match/);
  });
});
