import { describe, expect, it } from "vitest";
import { ActivityResponse } from "@/lib/contracts/dashboard";
import type { DiscoveryCounts } from "@/lib/contracts/discovery";
import type { IcpVersion } from "@/lib/contracts/icp";
import {
  KPI_CARDS,
  NEXT_STEPS,
  confirmedBreakdown,
  highestBuckets,
  icpFacts,
  kpiFoot,
  kpiHref,
  kpiNote,
  metricSeries,
  partialNote,
  regionName,
  researchSummary,
  searchSteps,
  searchTermsText,
  searchWhen,
  searchesUsed,
  setupDoneCount,
  setupProgressWords,
  setupSteps,
  showsChip,
  statusCount,
  weekdayDays,
} from "./home";
import { buildActivityResponse } from "./mocks/dashboard";

const NOW = new Date("2026-12-09T10:42:00Z");
const TODAY = "2026-12-09";
const request = { from: "2026-11-10", to: "2026-12-09", group: "day" as const, compare: "previous_period" as const, tz: "UTC" };
const busy = () => ActivityResponse.parse(buildActivityResponse(request, "busy", NOW));

describe("KPI cards (Home choices 1 to 6, E1, C1, R1, H1, D1, KN1)", () => {
  it("opens Companies filtered to the card's status", () => {
    expect(KPI_CARDS.map((c) => c.title)).toEqual(["Companies", "Researched", "Needs resolution", "On hold"]);
    expect(kpiHref(KPI_CARDS[0])).toBe("/companies");
    expect(kpiHref(KPI_CARDS[1])).toBe("/companies?status=RESEARCHED");
    expect(kpiHref(KPI_CARDS[2])).toBe("/companies?status=NEEDS_RESOLUTION");
    expect(kpiHref(KPI_CARDS[3])).toBe("/companies?status=ON_HOLD");
  });

  it("reads a count of 0 when the summary has no row for the status", () => {
    expect(statusCount({ RESEARCHED: 126 }, "RESEARCHED")).toBe(126);
    expect(statusCount({ RESEARCHED: 126 }, "FAILED")).toBe(0);
  });

  it("words the On hold note for a researcher as neutral (choice Z1)", () => {
    expect(kpiNote("hold", true)).toBe("Paused until you release them");
    expect(kpiNote("hold", false)).toBe("Paused until a reviewer or admin releases them");
    expect(kpiNote("resolution", false)).toBe("Something needs a person");
  });

  it("names the earlier figure under each KPI, and says so in one sentence when both periods are 0", () => {
    expect(kpiFoot("companies", 193, 164)).toEqual({ strong: "193 added in this period, 164 before" });
    expect(kpiFoot("researched", 370, 225)).toEqual({ lead: "Research finished: ", strong: "370 in this period, 225 before" });
    expect(kpiFoot("hold", 7, 0)).toEqual({ strong: "7 holds placed by a person in this period, 0 before" });
    expect(kpiFoot("hold", 1, null)).toEqual({ strong: "1 hold placed by a person in this period" });
    expect(kpiFoot("researched", 0, 0)).toEqual({ strong: "No research finished in this period" });
    expect(kpiFoot("hold", 0, null)).toEqual({ strong: "No holds placed in this period" });
    expect(kpiFoot("companies", 0, 5)).toEqual({ strong: "0 added in this period, 5 before" });
  });

  it("shows a change chip only when something is compared and at least one period has a value", () => {
    expect(showsChip(10, 8)).toBe(true);
    expect(showsChip(0, 4)).toBe(true);
    expect(showsChip(4, 0)).toBe(true);
    expect(showsChip(0, 0)).toBe(false);
    expect(showsChip(5, null)).toBe(false);
    expect(showsChip(undefined, 5)).toBe(false);
  });
});

describe("Research finished (the step line)", () => {
  it("has one point per bucket with the earlier bucket at the same place", () => {
    const a = busy();
    const points = metricSeries(a, "research_finished");
    expect(points).toHaveLength(a.current.buckets.length);
    expect(points[0].label).toBe("10 Nov");
    expect(points.every((p) => typeof p.previous === "number")).toBe(true);
    expect(points.reduce((s, p) => s + p.value, 0)).toBe(a.current.totals.research_finished);
  });

  it("leaves out the earlier line when nothing is compared", () => {
    const a = ActivityResponse.parse(buildActivityResponse({ ...request, compare: "none" }, "busy", NOW));
    expect(metricSeries(a, "research_finished").every((p) => p.previous === undefined)).toBe(true);
  });

  it("counts every tie for the highest bucket and none when all are 0", () => {
    const a = busy();
    const top = highestBuckets(a.current.buckets, "research_finished");
    expect(top).not.toBeNull();
    expect(top?.days.length).toBeGreaterThan(0);
    const empty = ActivityResponse.parse(buildActivityResponse(request, "empty", NOW));
    expect(highestBuckets(empty.current.buckets, "research_finished")).toBeNull();
  });

  it("says that today is counted up to the time of the read, in the viewer's time zone", () => {
    const a = busy();
    expect(partialNote(a, TODAY, "UTC")).toBe("9 Dec is counted up to 10:42.");
    expect(partialNote(a, TODAY, "Asia/Kolkata")).toBe("9 Dec is counted up to 16:12.");
  });

  it("says nothing when the range ended before today", () => {
    const a = ActivityResponse.parse(buildActivityResponse({ ...request, from: "2026-10-01", to: "2026-10-31" }, "busy", NOW));
    expect(partialNote(a, TODAY, "UTC")).toBeNull();
  });

  it("names the week for a weekly chart", () => {
    const a = ActivityResponse.parse(buildActivityResponse({ ...request, group: "week" }, "busy", NOW));
    expect(partialNote(a, TODAY, "UTC")).toBe("The week of 7 Dec is counted up to 10:42.");
  });

  it("reads the whole line aloud: range, total, change, highest, partial day", () => {
    const a = busy();
    const s = researchSummary(a, TODAY, "UTC");
    expect(s).toMatch(/^Research finished per day, 10 Nov to 9 Dec: [\d,]+ in total, /);
    expect(s).toContain("on the 30 days before (");
    expect(s).toMatch(/Highest: \d+ on /);
    expect(s.endsWith("9 Dec is counted up to 10:42.")).toBe(true);
  });

  it("says 'none in' when the earlier period had no research, and gives the weekday dots Monday first", () => {
    const a = busy();
    const none = { ...a, previous: a.previous && { ...a.previous, totals: { ...a.previous.totals, research_finished: 0 } } } as ActivityResponse;
    expect(researchSummary(none, TODAY, "UTC")).toContain(", none in the 30 days before.");
    const days = weekdayDays(a);
    expect(days.map((d) => d.short)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(days.reduce((s, d) => s + d.value, 0)).toBe(a.current.totals.companies_added);
    // The mock's companies arrive in batches that peak on Tuesday.
    expect(days.reduce((best, d) => (d.value > best.value ? d : best)).short).toBe("Tue");
  });
});

describe("Latest search", () => {
  const counts = (c: Partial<DiscoveryCounts>): DiscoveryCounts => ({ raw: 45, not_a_company: 15, own_domain: 0, excluded: 2, no_quote: 14, duplicates_in_run: 0, shortlisted: 8, ...c });

  it("makes five steps that never grow from one to the next", () => {
    const steps = searchSteps(counts({}));
    expect(steps.map((s) => s.label)).toEqual(["Search results", "Company websites", "Not excluded", "Showed a match", "Shortlisted"]);
    expect(steps.map((s) => s.count)).toEqual([45, 30, 28, 14, 8]);
    for (let i = 1; i < steps.length; i += 1) expect(steps[i].count).toBeLessThanOrEqual(steps[i - 1].count);
  });

  it("cannot draw a longer bar from a count the server did not explain", () => {
    const steps = searchSteps(counts({ raw: 5, not_a_company: 0, excluded: 0, no_quote: 0, shortlisted: 8 }));
    expect(steps[0].count).toBe(8);
    expect(steps[4].count).toBe(8);
    for (let i = 1; i < steps.length; i += 1) expect(steps[i].count).toBeLessThanOrEqual(steps[i - 1].count);
  });

  it("counts the weak matches as removed before the shortlist", () => {
    expect(searchSteps(counts({ weak_match: 4 }))[3].count).toBe(10);
  });

  it("words the time and the number of terms", () => {
    const iso = "2026-12-09T08:55:00Z";
    expect(searchWhen(iso, "UTC", TODAY, "sentence")).toBe("today at 08:55");
    expect(searchWhen(iso, "UTC", "2026-12-10", "sentence")).toBe("on 9 Dec at 08:55");
    expect(searchWhen(iso, "UTC", TODAY, "label")).toBe("Today, 08:55");
    expect(searchWhen(iso, "UTC", "2026-12-10", "label")).toBe("9 Dec");
    expect(searchWhen("not a date", "UTC", TODAY, "sentence")).toBe("earlier");
    expect(searchTermsText({ queries: [{ text: "a", industry: "x", country: "GB" }] })).toBe("1 search term");
    expect(searchTermsText({ queries: [] })).toBe("0 search terms");
  });

  it("breaks a confirmed shortlist down by what happened to each company", () => {
    const kept = (gate_result: string | null) => ({ removed: false, gate_result }) as never;
    const text = confirmedBreakdown([kept("ACCEPTED"), kept("ACCEPTED"), kept("DUPLICATE"), kept("SUPPRESSED"), { removed: true, gate_result: "ACCEPTED" } as never]);
    expect(text).toBe("4 shortlisted: 2 added, 1 already on your list, 1 on your do-not-contact list (added but not researched).");
    expect(confirmedBreakdown([])).toBeNull();
    expect(confirmedBreakdown([{ removed: true, gate_result: "ACCEPTED" } as never])).toBeNull();
  });
});

describe("Searches used (choice W1)", () => {
  it("shows no warning below 20 and the few-left words from 20, never colour alone", () => {
    expect(searchesUsed(3, 25)).toMatchObject({ used: 3, left: 22, warning: null, tone: "default", ariaLabel: "3 of 25 searches used in the last 24 hours. 22 left." });
    expect(searchesUsed(19, 25).warning).toBeNull();
    expect(searchesUsed(20, 25)).toMatchObject({ warning: "Few searches left: 5 of 25.", tone: "warning" });
    expect(searchesUsed(25, 25).warning).toBe("You have used all 25 searches for the last 24 hours. Try again later.");
  });

  it("never reports a negative number left", () => {
    expect(searchesUsed(30, 25).left).toBe(0);
  });
});

describe("ICP card (choice X1)", () => {
  const version = (over: Partial<IcpVersion>): IcpVersion =>
    ({
      version: 4,
      source: "manual",
      created_at: "2026-11-23T10:00:00Z",
      criteria: { niche: "Food and drink logistics", industries: ["Logistics", "Food manufacturing"], countries: ["GB", "IE"], employees_min: 20, employees_max: 500 },
      analysis: { confidence: { score: 82 } },
      ...over,
    }) as unknown as IcpVersion;

  it("lists the four facts and names the country, not the code", () => {
    const f = icpFacts(version({}));
    expect(f.rows).toEqual([
      { label: "Niche", value: "Food and drink logistics" },
      { label: "Industries", value: "Logistics, Food manufacturing" },
      { label: "Countries", value: "United Kingdom, Ireland" },
      { label: "Company size", value: "20 to 500 employees" },
    ]);
    expect(f).toMatchObject({ version: 4, how: "Changed on the ICP page", confidence: 82 });
  });

  it("leaves out a fact with no value and has no 'how' for a version made from the website", () => {
    const f = icpFacts(version({ source: "website", criteria: { industries: [] } as never, analysis: undefined }));
    expect(f.rows).toEqual([]);
    expect(f.how).toBeNull();
    expect(f.confidence).toBeNull();
  });

  it("falls back to the code when the runtime does not know the region", () => {
    expect(regionName("gb")).toBe("United Kingdom");
    expect(regionName("ZZ")).toBe("ZZ");
  });
});

describe("Setup checklist and Next steps (choices N1, S1, T1)", () => {
  const input = { orgName: "Northwind Agency", isAdmin: true, icp: null, hasTeam: false };

  it("gives an admin three steps and anyone else two", () => {
    expect(setupSteps(input).map((s) => s.key)).toEqual(["org", "icp", "team"]);
    expect(setupSteps({ ...input, isAdmin: false }).map((s) => s.key)).toEqual(["org", "icp"]);
  });

  it("starts with the organization done and offers a link on each open step", () => {
    const steps = setupSteps(input);
    expect(steps[0]).toMatchObject({ done: true, text: "Done. Northwind Agency is ready and you are its admin." });
    expect(steps[1]).toMatchObject({ done: false, cta: { href: "/icp", label: "Create it from your website" } });
    expect(steps[2]).toMatchObject({ done: false, cta: { href: "/members", label: "Invite members" } });
    expect(setupSteps({ ...input, isAdmin: false })[1].cta?.label).toBe("See the ICP");
    expect(setupSteps({ ...input, isAdmin: false })[0].text).toBe("Done. Northwind Agency is ready.");
  });

  it("counts a step done when its thing exists and words the progress", () => {
    const icp = { version: 2, source: "website" } as IcpVersion;
    const steps = setupSteps({ ...input, icp, hasTeam: true });
    expect(setupDoneCount(steps)).toBe(3);
    expect(setupProgressWords(steps)).toEqual({ open: "3 of 3 done", folded: "All 3 steps done" });
    expect(steps[1].text).toContain("Created automatically from your website (version 2)");
    expect(steps[1].cta).toBeUndefined();
    expect(setupProgressWords(setupSteps(input)).open).toBe("1 of 3 done");
  });

  it("has three next steps that open real pages", () => {
    expect(NEXT_STEPS.map((s) => s.href)).toEqual(["/import", "/offers", "/discover"]);
  });
});
