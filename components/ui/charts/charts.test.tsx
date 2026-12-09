import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Bell, Search } from "lucide-react";
import { STATUS_SWATCH } from "@/lib/ui/chart-palette";
import { ProgressBar } from "./ProgressBar";
import { StackedBar } from "./StackedBar";
import { FunnelChart } from "./FunnelChart";
import { StepLineChart } from "./StepLineChart";
import { DotMatrix } from "./DotMatrix";
import { ChartTable } from "./ChartTable";
import { DeltaChip, KpiValue } from "../Kpi";
import { InsightCard } from "../InsightCard";
import { IconButton } from "../IconButton";
import { ErrorBox } from "../ErrorBox";
import { BentoSkeleton } from "../BentoSkeleton";
import { BentoCard } from "../bento/BentoCard";
import { BentoCell, BentoGrid, bentoSpanClasses } from "../bento/BentoGrid";
import { CardMenu } from "../bento/CardMenu";
import { SegmentedControl } from "../SegmentedControl";
import { PillButton, PillSelect } from "../Pill";
import { Avatar } from "../Avatar";

/** Markup checks for the CR-012 component library: names, roles, sentences and tables (WCAG 2.2 AA, design-direction §2.2). */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|rgba?\(/;

const FUNNEL = [
  { key: "results", label: "Search results", count: 60 },
  { key: "sites", label: "Company websites", count: 42 },
  { key: "kept", label: "Not excluded", count: 39 },
  { key: "match", label: "Showed a match", count: 24 },
  { key: "short", label: "Shortlisted", count: 22 },
];

describe("ProgressBar", () => {
  it("is a progressbar with its values, named by one sentence", () => {
    const out = html(<ProgressBar label="Searches used in the last 24 hours" valueText="3 of 25" value={3} max={25} ariaLabel="3 of 25 searches used in the last 24 hours. 22 left." />);
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-valuenow="3"');
    expect(out).toContain('aria-valuemax="25"');
    expect(out).toContain('aria-label="3 of 25 searches used in the last 24 hours. 22 left."');
    expect(out).toContain("hatch");
  });

  it("is named by its label line when no sentence is given, and shows a sliver for small values", () => {
    const out = html(<ProgressBar label="Research used" valueText="1 of 500" value={1} max={500} />);
    const id = /<div id="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`aria-labelledby="${id}"`);
    expect(out).toContain("max(0.2%, 6px)");
  });
});

describe("StackedBar", () => {
  const parts = [
    { key: "RESEARCHED", label: "Researched", count: 812, swatch: STATUS_SWATCH.RESEARCHED },
    { key: "IMPORTED", label: "Imported", count: 214, swatch: STATUS_SWATCH.IMPORTED },
    { key: "FAILED", label: "Failed", count: 0, swatch: STATUS_SWATCH.FAILED },
  ];

  it("draws non-zero parts with patterns, a sentence and a key", () => {
    const out = html(<StackedBar label="Companies by status" parts={parts} table={{ caption: "Companies by status", headers: ["Status", "Companies"] }} />);
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Companies by status: 812 Researched, 214 Imported."');
    expect(out).toContain("pat-dots");
    expect(out).toContain("<b class=\"font-semibold tabular-nums\">812</b> Researched");
    // The table lists every part, including those at 0.
    expect(out).toContain("Show as table");
    expect(out).toContain(">Failed</th>");
  });

  it("draws nothing when every count is 0", () => {
    const out = html(<StackedBar label="Companies by status" parts={parts.map((p) => ({ ...p, count: 0 }))} />);
    expect(out).not.toContain('role="img"');
  });
});

describe("FunnelChart", () => {
  it("names the group with one sentence and each column with its own", () => {
    const out = html(<FunnelChart label="Latest search" steps={FUNNEL} />);
    expect(out).toContain('aria-label="Latest search: Search results 60, Company websites 42, Not excluded 39, Showed a match 24, Shortlisted 22."');
    expect(out).toContain('aria-label="Shortlisted: 22, 37% of search results"');
    expect(out).toContain('aria-pressed="true"');
    expect(out.match(/aria-pressed="false"/g)).toHaveLength(4);
  });

  it("draws the board's shapes: 80% tallest step and the side face drop", () => {
    const out = html(<FunnelChart label="Latest search" steps={FUNNEL} />);
    expect(out).toContain("height:80%");
    expect(out).toContain("clip-path:polygon(0 0, 100% 30%, 100% 100%, 0 100%)");
    expect(out).toContain("clip-path:polygon(0 0, 100% 35%, 100% 100%, 0 100%)");
    expect(out).toContain("of search results");
    expect(out).toContain("Show as table");
  });

  it("can start on another step and leave the table to the page", () => {
    const out = html(<FunnelChart label="Latest search" steps={FUNNEL} defaultActiveIndex={0} table={false} />);
    expect(out).toContain('aria-label="Search results: 60, 100% of search results"');
    expect(out).not.toContain("Show as table");
  });
});

describe("StepLineChart", () => {
  const points = Array.from({ length: 30 }, (_, i) => ({ label: `${i + 1} Nov`, value: i % 7, previous: (i + 2) % 5 }));

  it("is one image with the summary, a key, keyboard help and a table", () => {
    const out = html(<StepLineChart caption="Research finished per day" summary="Research finished per day: 85 in total." points={points} footnote="30 Nov is counted up to 10:42." />);
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Research finished per day: 85 in total."');
    expect(out).toContain('tabindex="0"');
    expect(out).toContain("arrow keys");
    expect(out).toContain("This period (85)");
    expect(out).toContain("Period before");
    expect(out).toContain("30 Nov is counted up to 10:42.");
    expect(out).toContain("Show as table");
    expect(out).not.toMatch(RAW_COLOUR);
  });

  it("highlights the latest highest day by default", () => {
    const out = html(<StepLineChart caption="c" summary="s" points={points} />);
    // values peak at 6 on days 7, 14, 21 and 28: the latest is 28 Nov.
    expect(out).toContain("on 28 Nov");
  });

  it("shows the empty box when nothing happened", () => {
    const out = html(<StepLineChart caption="c" summary="s" points={points.map((p) => ({ ...p, value: 0 }))} empty="No research finished in this period." />);
    expect(out).toContain("No research finished in this period.");
    expect(out).not.toContain("<svg");
  });

  it("leaves out the period before when no point has one", () => {
    const out = html(<StepLineChart caption="c" summary="s" points={points.map(({ label, value }) => ({ label, value }))} />);
    expect(out).not.toContain("Period before");
    expect(out).not.toContain("stroke-dasharray=\"4 4\"");
  });
});

describe("DotMatrix", () => {
  const days = [
    { short: "Mon", long: "Monday", value: 6 },
    { short: "Tue", long: "Tuesday", value: 68 },
    { short: "Wed", long: "Wednesday", value: 23 },
    { short: "Thu", long: "Thursday", value: 19 },
    { short: "Fri", long: "Friday", value: 36 },
    { short: "Sat", long: "Saturday", value: 0 },
    { short: "Sun", long: "Sunday", value: 0 },
  ];

  it("says the Home board sentence and draws 7-company dots", () => {
    const out = html(<DotMatrix lead="Companies added by weekday, 4 Nov – 3 Dec" days={days} total={{ value: 152, label: "companies added" }} change={{ value: 21 }} layout="stacked" />);
    expect(out).toContain(
      'aria-label="Companies added by weekday, 4 Nov – 3 Dec: Monday 6, Tuesday 68, Wednesday 23, Thursday 19, Friday 36, Saturday 0, Sunday 0. 152 in total, +21 on the period before. Peak: Tuesday."',
    );
    expect(out).toContain("Each dot is about 7 companies (rounded).");
    expect(out).toContain("<span>Peak:</span> <b>Tue</b>");
    expect(out).toContain("+21");
    expect(out).toContain("vs period before");
    // Tuesday: 68 / 7 rounds to 10 dots, dark teal.
    expect(out.match(/bg-chart-1/g)).toHaveLength(10);
  });

  it("joins tied peaks", () => {
    const out = html(<DotMatrix lead="By weekday" days={days.map((d) => ({ ...d, value: d.short === "Fri" ? 68 : d.value }))} />);
    expect(out).toContain("Peak: Tuesday and Friday.");
    expect(out).toContain("<b>Tue and Fri</b>");
  });
});

describe("ChartTable", () => {
  it("is a disclosure with a labelled table and a phone list", () => {
    const out = html(<ChartTable caption="Latest search" columns={[{ key: "s", header: "Step" }, { key: "n", header: "Companies", numeric: true }]} rows={[{ s: "Search results", n: 1284 }]} />);
    expect(out).toContain("<details");
    expect(out).toContain("Show as table");
    expect(out).toContain('role="region"');
    expect(out).toContain('<caption class="sr-only">Latest search</caption>');
    expect(out).toContain('<th scope="row"');
    expect(out).toContain("1,284");
    expect(out).toContain('<ul aria-label="Latest search"');
  });
});

describe("KpiValue and DeltaChip", () => {
  it("prints the final figure for screen readers and a dash when unknown", () => {
    expect(html(<KpiValue value={1284} />)).toContain('<span class="sr-only">1,284</span>');
    const unknown = html(<KpiValue value={null} />);
    expect(unknown).toContain("–");
    expect(unknown).toContain("Not available");
  });

  it("uses a shape and words, never colour alone", () => {
    const up = html(<DeltaChip current={412} previous={358} comparedTo="5 Oct – 3 Nov" />);
    expect(up).toContain("▲ 15%");
    expect(up).toContain("up 15%, better than 5 Oct – 3 Nov");
    expect(up).toContain("<svg");
    const down = html(<DeltaChip current={92} previous={100} comparedTo="last week" />);
    expect(down).toContain("▼ 8%");
    expect(down).toContain("down 8%, worse than last week");
    const neutral = html(<DeltaChip current={116} previous={100} better="neutral" comparedTo="last week" />);
    expect(neutral).toContain("up 16% compared to last week");
    expect(html(<DeltaChip current={5} previous={0} comparedTo="last week" />)).toContain("New: none in last week");
    expect(html(<DeltaChip current={5} previous={null} comparedTo="last week" />)).toContain("change not known");
  });
});

describe("InsightCard", () => {
  const items = [
    { key: "a", value: 12, heading: "companies need resolution", body: "Review them to finish research.", link: { href: "/companies", label: "Review conflicts" } },
    { key: "b", value: 3, heading: "imports finished" },
    { key: "c", heading: "No figure" },
  ];

  it("is a carousel with slide roles, buttons and the count, and no autoplay", () => {
    const out = html(<InsightCard items={items} />);
    expect(out).toContain('aria-roledescription="carousel"');
    expect(out).toContain('aria-roledescription="slide"');
    expect(out).toContain('aria-label="1 of 3"');
    expect(out).toContain('aria-label="Previous insight"');
    expect(out).toContain('aria-label="Next insight"');
    expect(out).toContain('aria-label="Insight 1 of 3, shown"');
    expect(out).toContain('aria-current="true"');
    expect(out).toContain('aria-label="Insight 3 of 3"');
    expect(out).toContain("1 / 3");
    expect(out).toContain("Review conflicts");
    expect(out).toContain("bg-insight");
  });

  it("hides the arrows and segments for one item, and shows the empty and error lines", () => {
    const one = html(<InsightCard items={items.slice(0, 1)} />);
    expect(one).not.toContain("Next insight");
    expect(one).not.toContain("1 / 1");
    expect(html(<InsightCard items={[]} />)).toContain("Nothing needs your attention right now.");
    expect(html(<InsightCard items={items} state="error" errorBody="They need your counts, which could not load." />)).toContain("Insights are not available.");
    expect(html(<InsightCard items={[]} state="loading" />)).toContain('role="status"');
  });
});

describe("IconButton", () => {
  it("adds the indicator's meaning to the name", () => {
    const out = html(<IconButton label="Notifications" icon={Bell} indicator={{ count: 3, label: "3 unread" }} />);
    expect(out).toContain('aria-label="Notifications, 3 unread"');
    expect(out).toContain(">3</i>");
    expect(html(<IconButton label="Notifications" icon={Bell} indicator={{ count: 0, label: "0 unread" }} />)).toContain('aria-label="Notifications"');
    expect(html(<IconButton label="Search" icon={Search} indicator={{ count: 120, label: "120 new" }} />)).toContain("99+");
  });
});

describe("BentoCard, BentoGrid and CardMenu", () => {
  it("names the card by its title and leaves out an empty menu", () => {
    const out = html(<BentoCard title="Latest search" menu={[]}>body</BentoCard>);
    const id = /<h2 id="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`aria-labelledby="${id}"`);
    expect(out).not.toContain("Card actions");
    expect(html(<CardMenu actions={[]} />)).toBe("");
  });

  it("shows the kebab button only with real actions", () => {
    const out = html(<BentoCard title="Research finished" menu={[{ label: "Open Companies", href: "/companies" }]} menuLabel="Research finished actions" />);
    expect(out).toContain('aria-label="Research finished actions"');
    expect(out).toContain('aria-expanded="false"');
  });

  it("uses literal span classes", () => {
    expect(bentoSpanClasses({ md: 3, xl: 4 })).toBe("md:col-span-3 xl:col-span-4");
    const out = html(
      <BentoGrid>
        <BentoCell span={{ md: 6, xl: 8 }}>a</BentoCell>
      </BentoGrid>,
    );
    expect(out).toContain("md:grid-cols-6 xl:grid-cols-12");
    expect(out).toContain("min-w-0");
  });
});

describe("states and controls", () => {
  it("ErrorBox is an alert with the board's words and a Try again button", () => {
    const out = html(<ErrorBox onRetry={() => {}} />);
    expect(out).toContain('role="alert"');
    expect(out).toContain("Something went wrong");
    expect(out).toContain("This page could not be shown. Try again, or open another page.");
    expect(out).toContain("Try again");
    expect(html(<ErrorBox />)).not.toContain("<button");
  });

  it("BentoSkeleton has one status line and hides the grey blocks", () => {
    const out = html(<BentoSkeleton />);
    expect(out.match(/role="status"/g)).toHaveLength(1);
    expect(out).toContain("Loading…");
    expect(out).toContain('aria-hidden="true"');
  });

  it("SegmentedControl is a fieldset of native radios", () => {
    const out = html(<SegmentedControl legend="Period" value="30" onChange={() => {}} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} />);
    expect(out).toContain("<fieldset");
    expect(out).toContain("<legend");
    expect(out.match(/type="radio"/g)).toHaveLength(2);
    expect(out).toMatch(/value="30"[^>]*checked=""|checked=""[^>]*value="30"/);
  });

  it("PillButton filter states are pressed, PillSelect is a labelled native select, Avatar is decoration", () => {
    expect(html(<PillButton variant="filter" pressed>Failed</PillButton>)).toContain('aria-pressed="true"');
    const sel = html(<PillSelect label="Frequency" value="d" onChange={() => {}} options={[{ value: "d", label: "Daily" }]} />);
    expect(sel).toContain("<select");
    expect(sel).toContain("Frequency");
    const av = html(<Avatar email="asha@acme.example" />);
    expect(av).toContain('aria-hidden="true"');
    expect(av).toContain("AS");
  });
});
