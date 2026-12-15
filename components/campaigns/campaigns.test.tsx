/**
 * The campaign screens (CR-015 phase C), rendered to static markup: the pure parts of the pages, the box that adds companies, the tick boxes of the Companies
 * list, the campaign line and chip of the Outreach screens and the Discover button. Clicks, focus and the calls themselves are covered by the API tests
 * (lib/ui/api-campaign.test.ts) and by the browser check on the practice-mode server. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CAMPAIGN_IN_OTHER_MESSAGE,
  CAMPAIGN_NOTHING_STARTED_NOTE,
  CAMPAIGN_NOT_A_LEAD_MESSAGE,
  type CampaignAddResult,
  type CampaignCompanyRow,
  type CampaignDetail,
  type CampaignFunnel,
  type CampaignList,
  type CampaignView,
} from "@/lib/contracts/campaign";
import type { CompanySummary } from "@/lib/contracts/company";
import type { CampaignRef } from "@/lib/contracts/outreach";
import { ADD_NEW_COMPANIES_LABEL, CAMPAIGN_VIEWER_TEXT, TRUNCATED_NOTE, tickState } from "@/lib/ui/campaign";
import { confirmOutcome } from "@/lib/ui/discovery";
import { NAV, navFor } from "@/components/shell/nav";
import { CardRows, SelectionBar, TableRows, type Ticks } from "@/components/companies/CompaniesView";
import { ConfirmedCard } from "@/components/discovery/ConfirmedCard";
import { CampaignChip } from "@/components/outreach/OutreachView";
import { CompanyCampaignLine } from "@/components/outreach/CompanyOutreachCard";
import { AddResultPanel, AddToCampaignChooser, CHOOSE_CAMPAIGN_MESSAGE, NEW_CHOICE } from "./AddToCampaignDialog";
import { CampaignDetailBody } from "./CampaignDetailView";
import { CampaignCards, CampaignEmpty, CampaignFilterBar, CampaignSkeleton, CampaignTable } from "./CampaignList";
import { CampaignMadeNote, CampaignsBody } from "./CampaignsView";
import { FunnelBars } from "./FunnelBars";
import { MembersCards, MembersTable } from "./MembersTable";
import { NewCampaignFields } from "./NewCampaignForm";
import { CampaignLine, CampaignStatusChip } from "./parts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/campaigns",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const noop = () => {};
/** The words of some markup, as a person reads them (tags removed, one space between words). */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ,/g, ",")
    .trim();

const SPRING = "00000000-0000-4000-a000-000000000001";
const COLD = "00000000-0000-4000-a000-000000000002";

const funnel = (over: Partial<CampaignFunnel> = {}): CampaignFunnel => ({ companies: 7, researched: 7, draft_ready: 7, approved: 6, sent: 4, replied: 2, meetings: 1, follow_ups_due: 1, ...over });

const campaign = (over: Partial<CampaignView> = {}): CampaignView => ({
  id: SPRING,
  name: "Spring logistics push",
  channel: "both",
  status: "ACTIVE",
  created_at: "2026-11-24T09:00:00.000Z",
  archived_at: null,
  funnel: funnel(),
  can_manage: true,
  ...over,
});
const cold = campaign({ id: COLD, name: "Cold storage outreach", channel: "email", created_at: "2026-12-06T09:00:00.000Z", funnel: funnel({ companies: 3, researched: 3, draft_ready: 3, approved: 2, sent: 2, replied: 0, meetings: 0, follow_ups_due: 0 }) });
const archived = campaign({ id: "00000000-0000-4000-a000-000000000003", name: "Autumn pilot", channel: "linkedin", status: "ARCHIVED", archived_at: "2026-11-20T09:00:00.000Z", can_manage: false });

const row = (over: Partial<CampaignCompanyRow> = {}): CampaignCompanyRow => ({
  company_id: "co_1",
  name: "Northwind Logistics",
  domain: "northwind.example",
  country: "GB",
  status: "RESEARCHED",
  draft_state: "DRAFT_READY",
  outcome: null,
  sent: false,
  added_at: "2026-11-25T09:00:00.000Z",
  ...over,
});
const rows: CampaignCompanyRow[] = [
  row(),
  row({ company_id: "co_2", name: "Atlas Distribution", domain: "atlas-distribution.example", draft_state: "EXPORTED", sent: true, outcome: "REPLIED" }),
  row({ company_id: "co_3", name: "Riverside Couriers", domain: "riverside-couriers.example", draft_state: "EXPORTED", sent: true, outcome: "MEETING" }),
];

const list = (over: Partial<CampaignList> = {}): CampaignList => ({ campaigns: [cold, campaign()], counts: { active: 2, archived: 1 }, can_create: true, ...over });
const detail = (over: Partial<CampaignDetail> = {}): CampaignDetail => ({ campaign: campaign(), companies: rows, truncated: false, ...over });

type BodyProps = Partial<React.ComponentProps<typeof CampaignDetailBody>>;
const body = (d: CampaignDetail, props: BodyProps = {}) =>
  renderToStaticMarkup(
    <CampaignDetailBody detail={d} canRename onRename={async () => {}} onArchive={noop} onRemove={noop} removing={null} notice={null} problem={null} {...props} />,
  );
/** What a Researcher gets: the same body with no handler for any change. */
const READ_ONLY: BodyProps = { canRename: false, onArchive: null, onRemove: null };

describe("the Campaigns page", () => {
  const render = (over: Partial<React.ComponentProps<typeof CampaignsBody>> = {}) =>
    renderToStaticMarkup(<CampaignsBody data={list()} shownFilter="active" error={null} filter="active" onFilter={noop} onRetry={noop} {...over} />);

  it("shows the pills with the whole organization's counts and the table and cards with every figure", () => {
    const html = render();
    const text = words(html);
    expect(text).toContain("Active · 2");
    expect(text).toContain("Archived · 1");
    expect(text).toContain("All · 3");
    expect(text).toContain("2 campaigns shown, newest first");
    expect(html).toContain('aria-pressed="true"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    for (const head of ["Campaign", "Status", "Companies", "Researched", "Draft ready", "Approved", "Sent", "Replied", "Meetings", "Follow-ups due"]) expect(html).toContain(head);
    expect(html).toContain(`href="/campaigns/${SPRING}"`);
    expect(html).toContain(`href="/campaigns/${COLD}"`);
    expect(text).toContain("Email and LinkedIn");
    expect(text).toContain("Made 24 Nov 2026");
    expect(html).toContain("<table");
    expect(html).toContain("<article");
  });

  it("marks the chosen pill for the filter in the address", () => {
    const html = renderToStaticMarkup(<CampaignFilterBar value="archived" counts={{ active: 2, archived: 1 }} onChange={noop} />);
    const pressed = [...html.matchAll(/<button\b[^>]*aria-pressed="true"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => words(m[1]));
    expect(pressed).toEqual(["Archived · 1"]);
  });

  it("shows a status chip with its words, not only a colour", () => {
    expect(words(renderToStaticMarkup(<CampaignStatusChip status="ACTIVE" />))).toContain("Active");
    expect(words(renderToStaticMarkup(<CampaignStatusChip status="ARCHIVED" />))).toContain("Archived");
  });

  it("lists the archived campaign with its status when the filter is All", () => {
    const html = renderToStaticMarkup(<CampaignTable campaigns={[cold, archived]} />);
    expect(words(html)).toContain("Autumn pilot");
    expect(words(html)).toContain("Archived");
    expect(renderToStaticMarkup(<CampaignCards campaigns={[archived]} />)).toContain("Autumn pilot");
  });

  it("shows a skeleton while loading, and a retry when the list could not be read", () => {
    expect(render({ data: null })).toContain('aria-label="Loading campaigns"');
    expect(renderToStaticMarkup(<CampaignSkeleton />)).toContain('role="status"');
    const failed = render({ data: null, error: "We could not load the campaigns." });
    expect(failed).toContain("Could not load the campaigns");
    expect(failed).toContain("We could not load the campaigns.");
    expect(failed).toContain("Try again");
  });

  it("keeps the skeleton while a new filter loads", () => {
    expect(render({ shownFilter: "archived" })).toContain('aria-label="Loading campaigns"');
  });

  it("says what an empty list means, for someone who can make a campaign and for someone who can not", () => {
    const none = { active: 0, archived: 0 };
    const mine = render({ data: list({ campaigns: [], counts: none }) });
    expect(words(mine)).toContain("No campaigns yet");
    expect(words(mine)).toContain("Make a campaign above");
    const theirs = render({ data: list({ campaigns: [], counts: none, can_create: false }) });
    expect(words(theirs)).toContain("A reviewer or admin can make a campaign");
    const onlyArchived = renderToStaticMarkup(<CampaignEmpty filter="active" counts={{ active: 0, archived: 2 }} canCreate onShowAll={noop} />);
    expect(words(onlyArchived)).toContain("No active campaigns");
    expect(onlyArchived).toContain("Show all campaigns");
    const everything = renderToStaticMarkup(<CampaignEmpty filter="all" counts={{ active: 0, archived: 0 }} canCreate onShowAll={noop} />);
    expect(everything).not.toContain("Show all campaigns");
  });

  it("says a new campaign is ready and where to open it, with no companies in it", () => {
    const html = renderToStaticMarkup(<CampaignMadeNote campaign={{ id: SPRING, name: "Summer LinkedIn test" }} />);
    expect(words(html)).toContain("Summer LinkedIn test is ready, with no companies in it yet.");
    expect(html).toContain(`href="/campaigns/${SPRING}"`);
  });

  it("has the viewer sentence for a person who can read only", () => {
    expect(CAMPAIGN_VIEWER_TEXT).toContain("Only a reviewer or admin can create or change one.");
  });
});

describe("the New campaign fields", () => {
  const render = (error: string | null = null) =>
    renderToStaticMarkup(<NewCampaignFields idPrefix="t" name="" onName={noop} channel="email" onChannel={noop} error={error} />);

  it("has a labelled name box and the three channels as radio buttons with Email chosen", () => {
    const html = render();
    expect(html).toContain('for="t-name"');
    expect(words(html)).toContain("Campaign name");
    const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
    expect(radios).toHaveLength(3);
    expect(radios.filter((r) => /checked/.test(r))).toHaveLength(1);
    expect(words(html)).toContain("Email LinkedIn Email and LinkedIn");
  });

  it("lets the channel options wrap on a narrow screen instead of scrolling sideways", () => {
    const html = render();
    expect(html).toContain("flex-wrap");
    expect(html).not.toContain("overflow-x-auto");
  });

  it("shows the server's sentence for a name already used under the box and ties it to the box", () => {
    const html = render("You already have a campaign with this name. Choose another name.");
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="t-name-error"');
    expect(words(html)).toContain("You already have a campaign with this name. Choose another name.");
    expect(render()).not.toContain("aria-invalid");
  });
});

describe("the funnel", () => {
  it("shows eight steps, each with its number, a bar and the same information in words", () => {
    const html = renderToStaticMarkup(<FunnelBars funnel={funnel()} />);
    expect(html.match(/<li\b/g)).toHaveLength(8);
    const text = words(html);
    for (const label of ["Companies", "Researched", "Draft ready", "Approved", "Sent", "Replied", "Meetings", "Follow-ups due"]) expect(text).toContain(label);
    expect(text).toContain("86% of the companies");
    expect(text).toContain("1 message to follow up");
    // The bars are decoration: hidden from a screen reader, which reads the words.
    const bars = [...html.matchAll(/<div aria-hidden="true"[^>]*><div[^>]*style="width:(\d+)%"/g)].map((m) => Number(m[1]));
    expect(bars).toEqual([100, 100, 100, 86, 57, 29, 14, 14]);
  });

  it("says plainly that some companies were removed after their message was sent", () => {
    const html = renderToStaticMarkup(<FunnelBars funnel={funnel({ companies: 2, researched: 2, draft_ready: 2, approved: 2, sent: 4, replied: 3, meetings: 1 })} />);
    expect(words(html)).toContain("Some companies were removed after their message was sent.");
    expect(words(renderToStaticMarkup(<FunnelBars funnel={funnel()} />))).not.toContain("were removed after their message was sent");
  });

  it("copes with an empty campaign", () => {
    const html = renderToStaticMarkup(<FunnelBars funnel={funnel({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 })} />);
    expect(words(html)).toContain("No company has been added yet");
    expect(words(html)).toContain("Nothing is due");
    expect(html).toContain("width:0%");
  });
});

describe("the campaign page", () => {
  it("gives a Reviewer or Admin Rename, Archive campaign, a Remove button for every company and the link to the sent messages", () => {
    const html = body(detail());
    const text = words(html);
    expect(text).toContain("Spring logistics push");
    expect(text).toContain("Rename");
    expect(text).toContain("Archive campaign");
    expect(text).toContain("Email and LinkedIn");
    expect(text).toContain("See the messages sent in this campaign");
    expect(html).toContain(`href="/outreach?campaign_id=${SPRING}"`);
    for (const r of rows) expect(html).toContain(`aria-label="Remove ${r.name} from this campaign"`);
    expect(html.match(/aria-label="Remove [^"]* from this campaign"/g)).toHaveLength(rows.length * 2); // the table and the phone cards
  });

  it("shows the member companies with status, draft, sent and outcome, each linked to its company page", () => {
    const html = body(detail());
    const text = words(html);
    expect(text).toContain("3 companies shown, newest added first");
    expect(text).toContain("Atlas Distribution");
    expect(text).toContain("atlas-distribution.example");
    expect(text).toContain("Replied");
    expect(text).toContain("Meeting booked");
    expect(text).toContain("No message sent");
    expect(html).toContain('href="/companies/co_1"');
    expect(html).toContain('<caption class="sr-only">Companies in this campaign, newest added first');
  });

  it("gives a Researcher the same page to read, with no Rename, no Archive and no Remove", () => {
    const html = body(detail(), READ_ONLY);
    const text = words(html);
    expect(text).toContain("Spring logistics push");
    expect(text).toContain("Atlas Distribution");
    expect(text).toContain("See the messages sent in this campaign");
    expect(text).not.toContain("Rename");
    expect(text).not.toContain("Archive campaign");
    expect(html).not.toMatch(/aria-label="Remove /);
    expect(html).not.toContain('<span class="sr-only">Remove</span>');
  });

  it("says the campaign is archived for good, offers no Archive or Remove, and keeps the companies and numbers", () => {
    const html = body(detail({ campaign: archived }), { onArchive: null, onRemove: null });
    const text = words(html);
    expect(text).toContain("Archived for good");
    expect(text).toContain("Its companies are free to join another campaign.");
    expect(text).toContain("Autumn pilot");
    expect(text).toContain("archived 20 Nov 2026");
    expect(text).not.toContain("Archive campaign");
    expect(html).not.toMatch(/aria-label="Remove /);
    expect(text).toContain("Atlas Distribution");
    expect(html).toContain(`href="/outreach?campaign_id=${archived.id}"`);
  });

  it("explains a campaign with no company, differently for who can add and who can not, and when archived", () => {
    const empty = detail({ companies: [], campaign: campaign({ funnel: funnel({ companies: 0 }) }) });
    expect(words(body(empty))).toContain("No company is in this campaign yet.");
    expect(words(body(empty))).toContain("Tick companies on the Companies page and choose Add to campaign.");
    expect(words(body(empty, READ_ONLY))).toContain("A reviewer or admin can add companies from the Companies page.");
    expect(words(body({ ...empty, campaign: archived }, { onArchive: null, onRemove: null }))).toContain("No company was in this campaign when it was archived.");
  });

  it("says when only the newest companies are listed", () => {
    expect(words(body(detail({ truncated: true })))).toContain(TRUNCATED_NOTE);
    expect(words(body(detail()))).not.toContain(TRUNCATED_NOTE);
  });

  it("shows what a removal did above the table, and the server's sentence when it was refused", () => {
    const ok = body(detail(), { memberNotice: { tone: "ok", text: "Northwind Logistics was removed from this campaign. A message already sent keeps naming it." } });
    expect(words(ok)).toContain("Northwind Logistics was removed from this campaign.");
    const refused = body(detail(), { memberProblem: "This company is not in this campaign." });
    expect(words(refused)).toContain("Not removed");
    expect(words(refused)).toContain("This company is not in this campaign.");
    expect(refused).toContain('role="alert"');
    expect(words(body(detail()))).not.toContain("Not removed");
  });

  it("shows a notice or a problem at the top of the page as it was given", () => {
    expect(words(body(detail(), { notice: { tone: "ok", text: "Renamed." } }))).toContain("Renamed.");
    expect(words(body(detail(), { problem: "You already have a campaign with this name. Choose another name." }))).toContain("You already have a campaign with this name. Choose another name.");
  });

  it("draws the table and the phone cards from the same rows", () => {
    expect(renderToStaticMarkup(<MembersTable rows={rows} onRemove={noop} removing={null} />)).toContain("<table");
    expect(renderToStaticMarkup(<MembersCards rows={rows} onRemove={null} removing={null} />)).toContain("<article");
  });

  it("dims the Remove button of the company that is being removed and says it is busy", () => {
    const html = renderToStaticMarkup(<MembersTable rows={rows} onRemove={noop} removing="co_1" />);
    expect(html).toContain('aria-busy="true"');
  });
});

describe("Add to campaign", () => {
  const chooser = (over: Partial<React.ComponentProps<typeof AddToCampaignChooser>> = {}) =>
    renderToStaticMarkup(
      <AddToCampaignChooser
        idPrefix="d"
        count={4}
        campaigns={[cold, campaign()]}
        loadError={null}
        choice=""
        onChoice={noop}
        name=""
        onName={noop}
        channel="email"
        onChannel={noop}
        nameError={null}
        failure={null}
        busy={false}
        onSubmit={noop}
        onCancel={noop}
        onRetry={noop}
        {...over}
      />,
    );

  it("offers the active campaigns and a new one, says what adding does not do, and keeps the button off until something is chosen", () => {
    const html = chooser();
    const text = words(html);
    expect(text).toContain("4 companies will be added to one campaign.");
    expect(text).toContain(CAMPAIGN_NOTHING_STARTED_NOTE);
    expect(text).toContain("Choose a campaign");
    expect(text).toContain("Cold storage outreach");
    expect(text).toContain("Spring logistics push");
    expect(text).toContain("7 companies");
    expect(text).toContain("A new campaign");
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toContain('aria-disabled="true"');
    expect(text).toContain(CHOOSE_CAMPAIGN_MESSAGE);
    expect(html).not.toMatch(/<button\b[^>]*type="submit"[^>]*\sdisabled[\s=>]/);
  });

  it("turns the button on when a campaign is chosen and names it for a new campaign", () => {
    const chosen = chooser({ choice: COLD });
    expect(chosen).not.toContain('aria-disabled="true"');
    expect(words(chosen)).toContain("Add to campaign");
    expect(words(chosen)).not.toContain(CHOOSE_CAMPAIGN_MESSAGE);
    const fresh = chooser({ choice: NEW_CHOICE, name: "Summer" });
    expect(words(fresh)).toContain("Create campaign and add");
    expect(words(fresh)).toContain("Campaign name");
    expect(fresh).toContain('type="text"');
  });

  it("says there is no active campaign yet and offers a new one", () => {
    const html = chooser({ campaigns: [] });
    expect(words(html)).toContain("You have no active campaign yet");
    expect(words(html)).toContain("A new campaign");
  });

  it("shows a skeleton while the campaigns load, and a retry when they could not be read", () => {
    expect(chooser({ campaigns: null })).toContain('aria-label="Loading campaigns"');
    const failed = chooser({ campaigns: null, loadError: "We could not load the campaigns." });
    expect(words(failed)).toContain("We could not load the campaigns.");
    expect(words(failed)).toContain("Try again");
  });

  it("shows a failure as it came and the name problem under the name", () => {
    expect(words(chooser({ failure: "Something went wrong." }))).toContain("Nothing was added");
    expect(chooser({ choice: NEW_CHOICE, nameError: "You already have a campaign with this name. Choose another name." })).toContain('role="alert"');
  });

  it("disables the choices while it works", () => {
    expect(chooser({ busy: true })).toContain("<fieldset disabled");
  });

  describe("the result", () => {
    const ref: CampaignRef = { id: COLD, name: "Cold storage outreach", status: "ACTIVE" };
    const result: CampaignAddResult = {
      added: 2,
      already_in_campaign: 1,
      skipped: [
        { company_id: "co_a", reason: "in_other_campaign", campaign: ref },
        { company_id: "co_b", reason: "not_a_lead", campaign: null },
      ],
      campaign: campaign(),
    };
    const nameOf = (id: string) => ({ co_a: "Atlas Distribution", co_b: "Redwood Tools" })[id];
    const html = renderToStaticMarkup(<AddResultPanel result={result} nameOf={nameOf} onClose={noop} />);
    const text = words(html);

    it("says what was added, what was already in it, and what was left out", () => {
      expect(text).toContain("Added 2 companies to Spring logistics push.");
      expect(text).toContain("1 company was already in this campaign.");
      expect(text).toContain("2 companies were left out:");
    });

    it("names each company that was left out with the server's sentence and a link to the other campaign", () => {
      expect(text).toContain("Atlas Distribution");
      expect(text).toContain(CAMPAIGN_IN_OTHER_MESSAGE);
      expect(text).toContain("Redwood Tools");
      expect(text).toContain(CAMPAIGN_NOT_A_LEAD_MESSAGE);
      expect(html).toContain(`href="/campaigns/${COLD}"`);
      expect(text).toContain("See Cold storage outreach");
    });

    it("links to the campaign, says nothing was started, and reads as a status", () => {
      expect(html).toContain(`href="/campaigns/${SPRING}"`);
      expect(text).toContain("Open Spring logistics push");
      expect(text).toContain(CAMPAIGN_NOTHING_STARTED_NOTE);
      expect(html).toContain('role="status"');
    });

    it("has no left-out list when everything was added", () => {
      const clean = words(renderToStaticMarkup(<AddResultPanel result={{ ...result, skipped: [], already_in_campaign: 0 }} nameOf={nameOf} onClose={noop} />));
      expect(clean).not.toContain("left out");
      expect(clean).not.toContain("already in this campaign");
    });

    it("says no company was added when none was", () => {
      expect(words(renderToStaticMarkup(<AddResultPanel result={{ ...result, added: 0 }} nameOf={nameOf} onClose={noop} />))).toContain("No company was added.");
    });
  });
});

describe("tick boxes on the Companies list", () => {
  const company = (i: number, over: Partial<CompanySummary> = {}): CompanySummary => ({
    id: `co_${i}`,
    name: `Company ${i}`,
    domain: `company${i}.example`,
    country: "GB",
    employees: 50,
    status: "RESEARCHED",
    hold_reason: null,
    possible_duplicate_of: null,
    created_at: "2026-12-01T09:00:00.000Z",
    ...over,
  });
  const companies = [company(1), company(2), company(3)];
  const ticks = (selected: string[]): Ticks => {
    const set = new Set(selected);
    return { selected: set, state: tickState(companies.map((c) => c.id), set), onToggle: noop, onPage: noop };
  };

  it("draws a box for every company and one to select the whole page, for a Reviewer or Admin", () => {
    const table = renderToStaticMarkup(<TableRows companies={companies} ticks={ticks([])} />);
    expect(table.match(/type="checkbox"/g)).toHaveLength(4);
    expect(table).toContain('aria-label="Select all companies on this page"');
    for (const c of companies) expect(table).toContain(`aria-label="Select ${c.name}"`);
    const cards = renderToStaticMarkup(<CardRows companies={companies} ticks={ticks([])} />);
    expect(cards.match(/type="checkbox"/g)).toHaveLength(4);
    expect(words(cards)).toContain("Select all on this page");
  });

  it("draws no box at all for a Researcher, who gets the list as it was", () => {
    expect(renderToStaticMarkup(<TableRows companies={companies} />)).not.toContain('type="checkbox"');
    expect(renderToStaticMarkup(<CardRows companies={companies} />)).not.toContain('type="checkbox"');
    expect(words(renderToStaticMarkup(<TableRows companies={companies} />))).toContain("Company 1");
  });

  it("ticks the boxes of the selected companies and the header when the whole page is selected", () => {
    const some = renderToStaticMarkup(<TableRows companies={companies} ticks={ticks(["co_2"])} />);
    const checked = [...some.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]).filter((i) => /checked/.test(i));
    expect(checked).toHaveLength(1);
    expect(checked[0]).toContain("Select Company 2");
    const all = renderToStaticMarkup(<TableRows companies={companies} ticks={ticks(["co_1", "co_2", "co_3"])} />);
    expect([...all.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]).every((i) => /checked/.test(i))).toBe(true);
  });

  it("keeps a 44 px target for every box", () => {
    expect(renderToStaticMarkup(<TableRows companies={companies} ticks={ticks([])} />)).toContain("size-11");
  });

  it("shows how many are selected with Add to campaign and Clear selection", () => {
    const html = renderToStaticMarkup(<SelectionBar count={3} onAdd={noop} onClear={noop} />);
    expect(words(html)).toContain("3 companies selected");
    expect(words(html)).toContain("Add to campaign");
    expect(words(html)).toContain("Clear selection");
    expect(html).toContain('aria-label="Selected companies"');
    expect(words(renderToStaticMarkup(<SelectionBar count={1} onAdd={noop} onClear={noop} />))).toContain("1 company selected");
  });
});

describe("the campaign on the company and Outreach screens", () => {
  const ref: CampaignRef = { id: SPRING, name: "Spring logistics push", status: "ACTIVE" };

  it("shows the campaign as a link on a message and on the company page, and says so quietly when there is none", () => {
    const line = renderToStaticMarkup(<CampaignLine campaign={ref} />);
    expect(words(line)).toBe("Campaign: Spring logistics push");
    expect(line).toContain(`href="/campaigns/${SPRING}"`);
    const company = renderToStaticMarkup(<CompanyCampaignLine campaign={ref} />);
    expect(words(company)).toContain("Campaign: Spring logistics push");
    expect(words(renderToStaticMarkup(<CompanyCampaignLine campaign={null} />))).toBe("Not in a campaign");
  });

  it("says an archived campaign is archived, so an old message does not look like a live one", () => {
    expect(words(renderToStaticMarkup(<CampaignLine campaign={{ ...ref, status: "ARCHIVED" }} />))).toContain("(archived)");
    expect(words(renderToStaticMarkup(<CampaignLine campaign={ref} />))).not.toContain("(archived)");
  });

  it("shows the removable chip of the Outreach page with the campaign name as a link and the note about the counts", () => {
    const html = renderToStaticMarkup(<CampaignChip campaign={{ id: SPRING, name: "Spring logistics push" }} onClear={noop} />);
    const text = words(html);
    expect(text).toContain("Campaign: Spring logistics push");
    expect(html).toContain(`href="/campaigns/${SPRING}"`);
    expect(text).toContain("Only messages sent in this campaign are listed.");
    expect(text).toContain("The numbers on the filters count every campaign.");
    expect(html).toMatch(/<button\b[^>]*aria-label="[^"]*[Rr]emove/);
  });

  it("shows the chip before the campaign's name arrives", () => {
    expect(words(renderToStaticMarkup(<CampaignChip campaign={{ id: SPRING, name: null }} onClear={noop} />))).toContain("Campaign: loading");
  });
});

describe("Discover: adding the new companies", () => {
  const outcome = confirmOutcome([
    { removed: false, gate_result: "ACCEPTED", research_started: true },
    { removed: false, gate_result: "ACCEPTED", research_started: true },
    { removed: false, gate_result: "BLOCKED_EXISTING_CLIENT", research_started: false },
  ]);

  it("draws a button of its own, apart from the confirmation, for a person who can manage campaigns", () => {
    const html = renderToStaticMarkup(<ConfirmedCard outcome={outcome} headingRef={null} onAddToCampaign={noop} />);
    expect(words(html)).toContain(ADD_NEW_COMPANIES_LABEL);
    expect(words(html)).toContain(CAMPAIGN_NOTHING_STARTED_NOTE);
    expect(words(html)).toContain("See your companies");
    expect(words(html)).not.toContain("Confirm and start research");
  });

  it("draws nothing extra when the run created no company or the person can not manage campaigns", () => {
    const html = renderToStaticMarkup(<ConfirmedCard outcome={outcome} headingRef={null} />);
    expect(words(html)).not.toContain(ADD_NEW_COMPANIES_LABEL);
    expect(words(html)).not.toContain(CAMPAIGN_NOTHING_STARTED_NOTE);
    expect(words(html)).toContain("Shortlist confirmed");
  });
});

describe("the navigation", () => {
  it("has Campaigns right after Outreach, for every role", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]]) {
      const labels = navFor(roles).map((i) => i.label);
      expect(labels.indexOf("Campaigns"), roles.join()).toBe(labels.indexOf("Outreach") + 1);
    }
    expect(NAV.find((i) => i.label === "Campaigns")).toMatchObject({ href: "/campaigns" });
    expect(NAV.find((i) => i.label === "Campaigns")?.adminOnly).toBeUndefined();
  });

  it("keeps Members for an Admin only", () => {
    expect(navFor(["admin"]).map((i) => i.label)).toContain("Members");
    expect(navFor(["reviewer"]).map((i) => i.label)).not.toContain("Members");
    expect(navFor(["researcher"]).map((i) => i.label)).not.toContain("Members");
  });
});

describe("plain words", () => {
  it("uses no em dash or en dash in anything the campaign screens print", () => {
    const html = [
      renderToStaticMarkup(<CampaignsBody data={list()} shownFilter="active" error={null} filter="active" onFilter={noop} onRetry={noop} />),
      body(detail()),
      body(detail({ campaign: archived }), { onArchive: null, onRemove: null }),
      body(detail(), READ_ONLY),
      renderToStaticMarkup(<FunnelBars funnel={funnel({ companies: 2, sent: 4 })} />),
      renderToStaticMarkup(<CampaignEmpty filter="active" counts={{ active: 0, archived: 0 }} canCreate onShowAll={noop} />),
      renderToStaticMarkup(<SelectionBar count={2} onAdd={noop} onClear={noop} />),
    ].join(" ");
    expect(html).not.toMatch(/—|–|&#x2014;|&#x2013;/);
  });
});
