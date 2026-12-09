import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setupServer } from "msw/node";
import { ActivityResponse } from "@/lib/contracts/dashboard";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import type { IcpState } from "@/lib/contracts/icp";
import type { Role } from "@/lib/contracts/status";
import type { MeResponse } from "@/lib/contracts/org";
import { api, setApiBaseUrl } from "@/lib/ui/api";
import { defaultRangeState, localToday } from "@/lib/ui/date-range";
import { KPI_CARDS, setupSteps } from "@/lib/ui/home";
import { buildActivityResponse, seedActivity } from "@/lib/ui/mocks/dashboard";
import { createHandlers } from "@/lib/ui/mocks/handlers";
import { createMockDb } from "@/lib/ui/mocks/state";
import { can } from "@/lib/ui/permissions";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { CompaniesAddedCard, ResearchCard } from "./ActivityCards";
import { AskDock } from "./AskDock";
import { DateRangeControl, RangeCompareLine } from "./DateRangeControl";
import { KpiCard } from "./KpiCard";
import { IcpCard, LatestSearchCard, SearchesUsedCard } from "./SearchCards";
import { NextStepsCard, SetupChecklistCard } from "./SetupCards";
import { DashboardView } from "@/components/shell/DashboardView";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));
beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
  seedActivity(db, "activity");
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const NOW = new Date("2026-12-09T10:42:00Z");
const TODAY = "2026-12-09";
const activity = ActivityResponse.parse(buildActivityResponse({ from: "2026-11-10", to: "2026-12-09", group: "day", compare: "previous_period", tz: "UTC" }, "busy", NOW));
const quietActivity = ActivityResponse.parse(buildActivityResponse({ from: "2026-11-10", to: "2026-12-09", group: "day", compare: "previous_period", tz: "UTC" }, "empty", NOW));

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const render = (node: React.ReactElement, roles: Role[] = ["admin"]) => renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);

describe("KPI card (Home choices 1 to 6, E1, C1, R1, H1, D1, KN1)", () => {
  const props = { canReview: true, summary: "ready", activity: "ready", comparedTo: "11 Oct – 9 Nov" } as const;

  it("is a link over the whole card to Companies filtered to the status, with the words for screen readers", () => {
    const html = render(<KpiCard {...props} def={KPI_CARDS[1]} count={126} change={{ current: 370, previous: 225 }} />);
    expect(html).toContain('href="/companies?status=RESEARCHED"');
    expect(html).toContain("Researched");
    expect(html).toContain("Open Companies filtered to Researched");
    expect(html).toContain("126");
    expect(html).toContain("Findings and fit scores ready");
    expect(html).toContain("Research finished: ");
    expect(html).toContain("370 in this period, 225 before");
    expect(html).toContain("up 64%, better than 11 Oct – 9 Nov");
  });

  it("shows no chip for 'Needs resolution' because no earlier count is kept", () => {
    const html = render(<KpiCard {...props} def={KPI_CARDS[2]} count={9} change={null} comparedTo={null} />);
    expect(html).toContain("No earlier count is kept, so no change is shown.");
    expect(html).not.toContain("compared to");
    expect(render(<KpiCard {...props} def={KPI_CARDS[2]} count={0} change={null} comparedTo={null} />)).toContain("Nothing to decide");
  });

  it("shows no chip when both periods are 0 and says so in words", () => {
    const html = render(<KpiCard {...props} def={KPI_CARDS[3]} count={0} change={{ current: 0, previous: 0 }} />);
    expect(html).toContain("No holds placed in this period");
    expect(html).not.toContain("compared to");
  });

  it("words the On hold note for a researcher without 'you release'", () => {
    expect(render(<KpiCard {...props} canReview={false} def={KPI_CARDS[3]} count={4} change={null} comparedTo={null} />)).toContain("Paused until a reviewer or admin releases them");
    expect(render(<KpiCard {...props} def={KPI_CARDS[3]} count={4} change={null} comparedTo={null} />)).toContain("Paused until you release them");
  });

  it("marks the card busy while the counts load, and says 'Count unavailable' when they could not", () => {
    expect(render(<KpiCard {...props} summary="loading" def={KPI_CARDS[0]} count={null} change={null} comparedTo={null} />)).toContain('aria-busy="true"');
    const failed = render(<KpiCard {...props} summary="error" def={KPI_CARDS[0]} count={null} change={null} comparedTo={null} />);
    expect(failed).toContain("Count unavailable");
    expect(failed).toContain("Could not load");
  });

  it("keeps the count when only the earlier-period numbers could not load", () => {
    const html = render(<KpiCard {...props} activity="error" def={KPI_CARDS[0]} count={256} change={null} comparedTo={null} />);
    expect(html).toContain("256");
    expect(html).toContain("Could not load");
  });
});

describe("Research finished and Companies added", () => {
  it("shows the total, the chip against the earlier period, the table and the AI box", () => {
    const html = render(<ResearchCard state="ready" activity={activity} today={TODAY} tz="UTC" noResearchYet={false} chartHeight={290} />);
    expect(html).toContain("Research finished");
    expect(html).toContain("Per day, any result");
    expect(html).toContain(`vs 11 Oct – 9 Nov (${activity.previous?.totals.research_finished.toLocaleString("en-GB")})`);
    expect(html).toContain("Show as table");
    expect(html).toContain("9 Dec is counted up to 10:42.");
    expect(html).toContain("Ask about your numbers");
  });

  it("says the week and the Monday for a weekly chart", () => {
    const weekly = ActivityResponse.parse(buildActivityResponse({ from: "2026-11-10", to: "2026-12-09", group: "week", compare: "none", tz: "UTC" }, "busy", NOW));
    const html = render(<ResearchCard state="ready" activity={weekly} today={TODAY} tz="UTC" noResearchYet={false} chartHeight={210} />);
    expect(html).toContain("Per week, any result");
    expect(html).toContain("Week starting");
    expect(html).toContain("The week of 7 Dec is counted up to 10:42.");
    expect(html).toContain("in 10 Nov – 9 Dec");
  });

  it("explains an empty period, and a young organization", () => {
    expect(render(<ResearchCard state="ready" activity={quietActivity} today={TODAY} tz="UTC" noResearchYet={false} chartHeight={210} />)).toContain("No research finished in this period.");
    expect(render(<ResearchCard state="ready" activity={quietActivity} today={TODAY} tz="UTC" noResearchYet chartHeight={210} />)).toContain("It can start once you have an ICP and companies.");
  });

  it("has a loading state (aria-busy) and an error state (alert) that keep the AI box", () => {
    expect(render(<ResearchCard state="loading" activity={null} today={TODAY} tz="UTC" noResearchYet={false} chartHeight={210} />)).toContain('aria-busy="true"');
    const failed = render(<ResearchCard state="error" activity={null} today={TODAY} tz="UTC" noResearchYet={false} chartHeight={210} />);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Research activity could not load.");
    expect(failed).toContain("Number unavailable");
    expect(failed).toContain("Ask about your numbers");
  });

  it("draws the weekday dots with the total, the change and a table, or says nothing was added", () => {
    const html = render(<CompaniesAddedCard state="ready" activity={activity} today={TODAY} />);
    expect(html).toContain("Companies added");
    expect(html).toContain("By weekday, 10 Nov – 9 Dec");
    expect(html).toContain("companies added");
    expect(html).toContain("vs period before");
    expect(html).toContain("Show as table");
    expect(render(<CompaniesAddedCard state="ready" activity={quietActivity} today={TODAY} />)).toContain("No companies added in this period.");
    expect(render(<CompaniesAddedCard state="error" activity={null} today={TODAY} />)).toContain("Companies added could not load.");
  });
});

describe("Latest search, Searches used and ICP", () => {
  let discovery: DiscoveryState;
  let icp: IcpState;
  beforeAll(async () => {
    discovery = await api.getDiscovery();
    icp = await api.getIcp();
  });

  it("shows the funnel, the status, the table and a link to the shortlist for a search that is ready to confirm", () => {
    const html = render(<LatestSearchCard state="ready" discovery={discovery} tz="UTC" today={localToday("UTC")} isAdmin />);
    expect(html).toContain("Latest search");
    expect(html).toContain("Ready to confirm");
    expect(html).toContain("Search results");
    expect(html).toContain("Shortlisted");
    expect(html).toContain("Show as table");
    expect(html).toContain("Open the shortlist");
    expect(html).toContain('href="/discover"');
    expect(html).toMatch(/\d+ search terms?/);
  });

  it("says there is no search yet, and offers Discover only to an admin", () => {
    const none = { ...discovery, run: null, candidates: [] } as DiscoveryState;
    const admin = render(<LatestSearchCard state="ready" discovery={none} tz="UTC" today={TODAY} isAdmin />);
    expect(admin).toContain("No search has run yet.");
    expect(admin).toContain("Find companies on Discover");
    expect(render(<LatestSearchCard state="ready" discovery={none} tz="UTC" today={TODAY} isAdmin={false} />)).not.toContain("Find companies on Discover");
  });

  it("has a loading and an error state", () => {
    expect(render(<LatestSearchCard state="loading" discovery={null} tz="UTC" today={TODAY} isAdmin />)).toContain('aria-busy="true"');
    expect(render(<LatestSearchCard state="error" discovery={null} tz="UTC" today={TODAY} isAdmin />)).toContain("The latest search could not load.");
  });

  it("shows the searches used as a bar with the words, and warns in words when few are left", () => {
    const html = render(<SearchesUsedCard state="ready" discovery={{ ...discovery, runs_today: 3, runs_per_day: 25 }} hasIcp />);
    expect(html).toContain("3 of 25 searches used in the last 24 hours.");
    expect(html).toContain("22 left.");
    expect(html).toContain("Each search reads at most 60 results and shortlists at most 25.");
    expect(render(<SearchesUsedCard state="ready" discovery={{ ...discovery, runs_today: 21, runs_per_day: 25 }} hasIcp />)).toContain("Few searches left: 4 of 25.");
    expect(render(<SearchesUsedCard state="ready" discovery={discovery} hasIcp={false} />)).toContain("Searching needs a finished ICP and a chosen offer.");
  });

  it("shows the ICP version, the confidence from code (not AI), four facts and a link", () => {
    const html = render(<IcpCard state="ready" icp={icp.current} tz="UTC" isAdmin />);
    expect(html).toContain("ICP");
    expect(html).toMatch(/Version \d+ is active/);
    expect(html).toContain("worked out by StoolGTM, not by AI");
    expect(html).toContain("Niche");
    expect(html).toContain('href="/icp"');
  });

  it("tells an admin to create the ICP from the website, and anyone else to look", () => {
    expect(render(<IcpCard state="ready" icp={null} tz="UTC" isAdmin />)).toContain("Create it from your website");
    expect(render(<IcpCard state="ready" icp={null} tz="UTC" isAdmin={false} />)).toContain("See the ICP");
    expect(render(<IcpCard state="error" icp={null} tz="UTC" isAdmin />)).toContain("The ICP could not load.");
  });
});

describe("Setup checklist and Next steps (choices N1, S1, T1, M1)", () => {
  const open = setupSteps({ orgName: "Agency", isAdmin: true, icp: null, hasTeam: false });
  const done = setupSteps({ orgName: "Agency", isAdmin: true, icp: { version: 1, source: "website" } as never, hasTeam: true });

  it("shows the open checklist with progress, the next steps and the safety note", () => {
    const html = render(<SetupChecklistCard steps={open} />);
    expect(html).toContain("Setup checklist");
    expect(html).toContain("1 of 3 done");
    expect(html).toContain("Create it from your website");
    expect(html).toContain("Invite members");
    expect(html).toContain("Nothing is ever sent automatically.");
    for (const href of ["/import", "/offers", "/discover"]) expect(html).toContain(`href="${href}"`);
  });

  it("folds the finished checklist into one line with a button that has aria-expanded", () => {
    const html = render(<NextStepsCard steps={done} />);
    expect(html).toContain("All 3 steps done");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Show steps");
  });

  it("shows the links alone while the steps are not known", () => {
    const html = render(<NextStepsCard steps={null} />);
    expect(html).toContain("Next steps");
    expect(html).not.toContain("Setup checklist");
  });
});

describe("Date range control (Home board 'Date range')", () => {
  const state = { ...defaultRangeState(TODAY) };

  it("shows the range, the words 'compared to' and the earlier range as two segments, each opening the panel", () => {
    const html = render(<DateRangeControl today={TODAY} state={state} onApply={() => {}} />);
    expect(html).toContain("10 Nov – 9 Dec");
    expect(html).toContain("compared to");
    expect(html).toContain("11 Oct – 9 Nov");
    expect(html).toContain('aria-label="Date range: 10 Nov – 9 Dec"');
    expect(html).toContain('aria-label="Compared to: 11 Oct – 9 Nov"');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it("shows one segment when nothing is compared", () => {
    const html = render(<DateRangeControl today={TODAY} state={{ ...state, compare: "none" }} onApply={() => {}} />);
    expect(html).not.toContain("compared to");
    expect(html).not.toContain("Compared to:");
  });

  it("says both ranges in one line for the phone", () => {
    expect(render(<RangeCompareLine today={TODAY} state={state} />)).toContain("10 Nov – 9 Dec compared to 11 Oct – 9 Nov");
    expect(render(<RangeCompareLine today={TODAY} state={{ ...state, compare: "none" }} />)).not.toContain("compared to");
  });
});

describe("AI box (Home board 'AI box', choices A1, Q1)", () => {
  it("starts idle: a labelled field, the 300-character counter, the three questions and the safety line", () => {
    const html = render(<AskDock />);
    expect(html).toContain("Ask about your numbers");
    expect(html).toContain("Ask a question about your StoolGTM numbers");
    expect(html).toContain("Ask about your companies, research and searches…");
    expect(html).toContain("Up to 300 characters");
    expect(html).toContain("0 / 300");
    for (const label of ["What next?", "What changed?", "Where is work stuck?"]) expect(html).toContain(label);
    expect(html).toContain("Answers use only your StoolGTM numbers.");
    expect(html).toContain('aria-label="Send question"');
  });

  it("has an answer area that is always on the page and read out politely", () => {
    const html = render(<AskDock />);
    expect(html).toMatch(/aria-live="polite"/);
    expect(html).not.toContain("aria-busy");
  });

  it("does not show an answer, an error or the limit before anything is asked", () => {
    const html = render(<AskDock />);
    expect(html).not.toContain("Numbers used");
    expect(html).not.toContain("We could not get an answer.");
    expect(html).not.toContain("the most allowed");
  });
});

describe("Home page by role (server render shows the loading skeleton: today's date is a browser fact)", () => {
  it.each([["admin"], ["researcher"], ["reviewer"]] as const)("renders the skeleton with a status line for a %s", (role) => {
    const html = render(<DashboardView />, [role]);
    expect(html).toContain("Loading your numbers…");
  });
});
