import { describe, expect, it } from "vitest";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import { INSIGHTS_MAX, homeInsights, removedByContactCheck, shortlistWaiting } from "./insights";

const NOW_DAY = "2026-12-09";

function discovery(over: { status?: string; stale?: boolean; kept?: number; removedByContact?: number } = {}): DiscoveryState {
  const kept = over.kept ?? 8;
  const candidates = [
    ...Array.from({ length: kept }, (_, i) => ({ id: `k${i}`, removed: false, fit: [{ criterion: "industry", matched: true }] })),
    ...Array.from({ length: over.removedByContact ?? 0 }, (_, i) => ({ id: `r${i}`, removed: true, fit: [{ criterion: "contact", matched: false }] })),
    { id: "manual", removed: true, fit: [{ criterion: "industry", matched: true }] },
  ];
  return {
    run: { id: "run1", status: over.status ?? "SHORTLISTED", created_at: "2026-12-09T08:55:00Z", counts: { shortlisted: 9 } },
    stale: over.stale ?? false,
    candidates,
  } as unknown as DiscoveryState;
}

const input = (over: Partial<Parameters<typeof homeInsights>[0]> = {}) => ({ byStatus: {}, discovery: null, roles: ["admin"] as const, tz: "UTC", today: NOW_DAY, ...over });

describe("Home Insights card (kickoff decision 10, choice G1): facts from the numbers, in plain code", () => {
  it("is empty when nothing needs attention", () => {
    expect(homeInsights(input())).toEqual([]);
    expect(homeInsights(input({ byStatus: { RESEARCHED: 126, NEEDS_RESOLUTION: 0, FAILED: 0 } }))).toEqual([]);
  });

  it("orders the facts: decisions, then a shortlist, then failed research", () => {
    const items = homeInsights(input({ byStatus: { NEEDS_RESOLUTION: 9, FAILED: 3 }, discovery: discovery() }));
    expect(items.map((i) => i.key)).toEqual(["needs-resolution", "shortlist-waiting", "research-failed"]);
    expect(items.map((i) => i.value)).toEqual([9, 8, 3]);
    expect(items.length).toBeLessThanOrEqual(INSIGHTS_MAX);
  });

  it("links each fact to the filtered page", () => {
    const items = homeInsights(input({ byStatus: { NEEDS_RESOLUTION: 2, FAILED: 1 }, discovery: discovery() }));
    expect(items.map((i) => i.link?.href)).toEqual(["/companies?status=NEEDS_RESOLUTION", "/discover", "/companies?status=FAILED"]);
  });

  it("uses singular words for one", () => {
    const [one] = homeInsights(input({ byStatus: { NEEDS_RESOLUTION: 1 } }));
    expect(one.heading).toBe("company needs resolution");
    expect(homeInsights(input({ byStatus: { FAILED: 1 } }))[0].heading).toBe("company failed research");
  });

  it("words the resolution fact neutrally for a researcher (choice Z1)", () => {
    const [reviewer] = homeInsights(input({ byStatus: { NEEDS_RESOLUTION: 4 }, roles: ["reviewer"] }));
    const [researcher] = homeInsights(input({ byStatus: { NEEDS_RESOLUTION: 4 }, roles: ["researcher"] }));
    expect(reviewer.link?.label).toBe("Review conflicts");
    expect(reviewer.body).toContain("Review them to finish research.");
    expect(researcher.link?.label).toBe("See these companies");
    expect(researcher.body).toContain("A reviewer or admin decides.");
  });

  it("names when the search ran and how many the contact check removed", () => {
    const [item] = homeInsights(input({ discovery: discovery({ removedByContact: 2 }) }));
    expect(item.body).toBe("Your search today at 08:55 shortlisted 9 and the contact check removed 2. Nothing is researched until an admin confirms the shortlist.");
    const [plain] = homeInsights(input({ discovery: discovery() }));
    expect(plain.body).toContain("shortlisted 9. Nothing is researched");
  });

  it("is quiet about a shortlist that is not waiting", () => {
    expect(shortlistWaiting(null)).toBeNull();
    expect(shortlistWaiting(discovery({ stale: true }))).toBeNull();
    expect(shortlistWaiting(discovery({ status: "CONFIRMED" }))).toBeNull();
    expect(shortlistWaiting(discovery({ kept: 0 }))).toBeNull();
    expect(shortlistWaiting(discovery())).toMatchObject({ kept: 8, shortlisted: 9, checkRemoved: 0 });
  });

  it("counts only companies the contact check removed, not ones the person removed", () => {
    expect(removedByContactCheck(discovery({ removedByContact: 3 }).candidates)).toBe(3);
    expect(removedByContactCheck(discovery().candidates)).toBe(0);
  });
});
