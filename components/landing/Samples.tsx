import { CircleCheck, Link2, Target, TriangleAlert } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { StepBar } from "@/components/auth/StepBar";
import { Chip, ResultChip, SampleTag, SectionCard, TickList } from "./parts";
import { H2, H3_SM, P_LG, P_SM, EYEBROW } from "./styles";

/**
 * The product samples of the landing page: the four workflow previews (Features) and the three module samples (Modules 01
 * to 03). Every sample carries a visible "Sample data" label (Landing board) and is hidden from screen readers; the titles
 * and texts next to it carry the meaning. Names are invented (Fernhollow Foods, Larchmere Logistics; no personal name, choice
 * N1), results are Met, Not met or Unknown with a count, never a 0-100 number (choice F1), the ICP sample is the real ICP
 * page's own steps and rule types (choice S1), the Discover sample has no typed search and no Add button (choice P1), and the
 * two draft samples carry "Coming soon" because drafts are not built yet (choice D1). Tokens only.
 */

/* ---------- Features: four workflow cards ---------- */

const PREVIEW = "flex flex-col gap-2.5 rounded-2xl bg-surface-sunken px-3.5 pt-3 pb-3.5 sm:h-[216px]";
const PREVIEW_ROW = "m-0 flex min-h-[34px] min-w-0 items-center justify-between gap-2 rounded-[10px] bg-surface px-2.5 py-1.5 text-[12.5px] leading-[1.35] text-ink";
const PREVIEW_HEAD = "m-0 text-xs font-semibold text-ink";

function FeatureCard({ title, text, soon, children }: { title: string; text: string; soon?: boolean; children: React.ReactNode }) {
  return (
    <SectionCard as="li" className="gap-3.5">
      <div aria-hidden className={PREVIEW}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SampleTag />
          {soon ? <Chip tone="info">Coming soon</Chip> : null}
        </div>
        <div className="flex flex-1 flex-col justify-center gap-[7px]">{children}</div>
      </div>
      <h3 className={H3_SM}>
        {title}
        {soon ? <span className="sr-only"> (coming soon)</span> : null}
      </h3>
      <p className={P_SM}>{text}</p>
    </SectionCard>
  );
}

export function FeatureCards() {
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-4">
      <FeatureCard title="ICP builder" text="Describe your business and get a structured profile you can edit section by section.">
        <p className={PREVIEW_HEAD}>Ideal customer</p>
        {["Industry · Logistics, Food manufacturing", "Size · 20 to 500 employees", "Region · United Kingdom, Ireland"].map((t) => (
          <p key={t} className={PREVIEW_ROW}>
            <span>{t}</span>
          </p>
        ))}
      </FeatureCard>
      <FeatureCard title="Discover companies" text="Search by niche and country for real company websites, or import the lists you already have.">
        <p className="m-0 flex items-center gap-[7px] rounded-full bg-surface px-3 py-2 text-xs leading-[1.35] text-ink-muted">
          <Target aria-hidden className="size-3.5 shrink-0 text-brand" strokeWidth={1.8} />
          <span>From your ICP: Food and drink logistics · United Kingdom, Ireland</span>
        </p>
        <p className={PREVIEW_HEAD}>Shortlisted</p>
        {["lissadellcold.example", "northwicktemp.example"].map((d) => (
          <p key={d} className={cx(PREVIEW_ROW, "justify-start")}>
            <CircleCheckTick />
            <span className="min-w-0 [overflow-wrap:anywhere]">{d}</span>
          </p>
        ))}
      </FeatureCard>
      <FeatureCard title="Evidence & fit scores" text="Each ICP criterion gets its own score, backed by a quote and a link to the page it came from.">
        <p className={PREVIEW_HEAD}>Fernhollow Foods · 3 of 4 criteria met</p>
        {(
          [
            ["Industry", "met"],
            ["Company size", "met"],
            ["Hiring signal", "unknown"],
          ] as const
        ).map(([label, result]) => (
          <p key={label} className={PREVIEW_ROW}>
            <span>{label}</span>
            <ResultChip result={result} />
          </p>
        ))}
      </FeatureCard>
      <FeatureCard soon title="Drafts you approve" text="Messages are checked against the evidence, then wait for a person to approve them one at a time.">
        <p className="m-0 rounded-[10px] bg-surface p-2.5 text-[12.5px] leading-normal text-ink">
          Hello, before your second site opens in 2027, we can ask your customers what makes them stay or go…
        </p>
        <p className="m-0 flex gap-1.5">
          <span className="inline-flex h-[30px] flex-1 items-center justify-center rounded-[10px] bg-brand text-xs font-semibold text-on-brand">Approve</span>
          <span className="inline-flex h-[30px] flex-1 items-center justify-center rounded-[10px] bg-surface text-xs font-semibold text-ink">Edit</span>
        </p>
      </FeatureCard>
    </ul>
  );
}

function CircleCheckTick() {
  return <CircleCheck aria-hidden className="size-[13px] shrink-0 text-success" strokeWidth={2} />;
}

/* ---------- Modules 01 to 03 ---------- */

const MODULE_NAMES = ["Define your ICP", "Research with evidence", "Drafts a person approves"] as const;

const PANEL = "flex min-w-0 flex-col gap-3 rounded-[18px] bg-surface p-4 sm:p-[18px]";
const PANEL_LABEL = "m-0 text-[13px] text-ink-muted";
const PANEL_TITLE = "m-0 text-[14.5px] font-semibold text-ink";
const FINDING = "flex flex-col gap-1 rounded-[14px] bg-canvas p-3";
const FAKE = "inline-flex items-center justify-center rounded-[10px] text-[13px] font-semibold";

/** The text card of a module: the "01 · 02 · 03" list at its top (from 768 px; phones show "Module 01"), the heading and the text. */
function ModuleText({ index, title, text }: { index: 0 | 1 | 2; title: string; text: string }) {
  return (
    <SectionCard className="gap-4">
      <ol aria-label="Modules" className="m-0 mb-2 hidden list-none flex-col gap-2 p-0 text-sm text-ink-muted md:flex">
        {MODULE_NAMES.map((m, i) => (
          <li key={m} aria-current={i === index ? "true" : undefined} className={cx("flex items-center gap-2", i === index ? "font-[650] text-brand" : "pl-[15px]")}>
            {i === index ? <i aria-hidden className="size-[7px] shrink-0 rounded-full bg-accent-strong" /> : null}
            {String(i + 1).padStart(2, "0")} · {m}
          </li>
        ))}
      </ol>
      <p className={cx(EYEBROW, "md:hidden")}>Module {String(index + 1).padStart(2, "0")}</p>
      <h2 className={H2}>{title}</h2>
      <p className={P_LG}>{text}</p>
    </SectionCard>
  );
}

function ModuleSample({ soon, columns, children }: { soon?: boolean; columns: string; children: React.ReactNode }) {
  return (
    <SectionCard tone="sunken" className="gap-3.5">
      <div aria-hidden className="contents">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SampleTag />
          {soon ? <Chip tone="info">Coming soon</Chip> : null}
        </div>
        <div className={cx("grid flex-1 grid-cols-1 items-stretch gap-3 md:gap-3.5", columns)}>{children}</div>
      </div>
    </SectionCard>
  );
}

function ModuleRow({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 md:grid-cols-6 xl:grid-cols-12">{children}</div>;
}

const CRITERIA: readonly [string, string, boolean][] = [
  ["Industry is Logistics or Food manufacturing", "Must have", true],
  ["Based in the United Kingdom or Ireland", "Must have", true],
  ["20 to 500 employees", "Good to have", false],
  ["Shows signs of expansion", "Good to have", false],
  ["Is hiring", "Good to have", false],
  ["Recruitment agencies", "Rules a company out", false],
];

function Module01() {
  return (
    <ModuleRow>
      <div className="flex md:col-span-6 xl:col-span-4">
        <ModuleText
          index={0}
          title="Define who you sell to, precisely"
          text="Tell StoolGTM about your business and offers. It drafts an ideal customer profile with a clear niche, buyer roles and criteria, and you edit any section before it is used."
        />
      </div>
      <div className="flex md:col-span-6 xl:col-span-8">
        <ModuleSample columns="md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className={PANEL}>
            <StepBar
              label="ICP steps"
              steps={[
                { label: "Business information", state: "done" },
                { label: "ICP", state: "current" },
                { label: "Review", state: "todo" },
              ]}
            />
            <p className={PANEL_LABEL}>Niche</p>
            <p className="m-0 -mt-1.5 text-lg leading-[1.3] font-semibold text-brand">Food and drink logistics</p>
            <p className="m-0 flex items-start gap-2.5 rounded-2xl bg-warning-soft px-3 py-2.5 text-[13px] leading-[1.45] text-warning">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>Be specific: a narrow niche gives better searches and stronger fit scores.</span>
            </p>
          </div>
          <div className={PANEL}>
            <p className={PANEL_TITLE}>Criteria</p>
            <ul className="m-0 flex list-none flex-col p-0">
              {CRITERIA.map(([text, rule, must]) => (
                <li key={text} className="flex items-center justify-between gap-3 border-t border-line py-2.5 text-sm leading-[1.4] first:border-t-0 first:pt-0.5">
                  <span className="min-w-0 text-pretty">{text}</span>
                  <span className={cx("shrink-0 text-[13px]", must ? "font-semibold text-brand" : "text-ink-muted")}>{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </ModuleSample>
      </div>
    </ModuleRow>
  );
}

const MET_BAR = "hatch";
const NOT_MET_BAR = "pat-solid [--sw:var(--p-chart-5)]";
const UNKNOWN_BAR = "pat-dots [--sw:var(--p-chart-5)]";

function Module02() {
  return (
    <ModuleRow>
      <div className="flex md:col-span-6 xl:col-span-4">
        <ModuleText
          index={1}
          title="Research you can check, line by line"
          text="StoolGTM reads up to ten pages of each company's own website. Every finding keeps the quote and the link, and conflicting facts are flagged for you to resolve."
        />
      </div>
      <div className="flex md:col-span-6 xl:col-span-8">
        <ModuleSample columns="md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className={PANEL}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b className="text-[15px] font-semibold text-brand">Fernhollow Foods</b>
              <Chip tone="success" icon={CircleCheck}>
                Researched
              </Chip>
            </div>
            <p className={PANEL_LABEL}>Fit by criterion</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <b className="text-[2.5rem] leading-none font-medium tracking-[-0.04em] tabular-nums">3</b>
              <span className="text-[13px] text-ink-muted">of 4 criteria met</span>
            </div>
            <div className="flex h-[18px] gap-[3px] overflow-hidden rounded-full">
              <span className={cx("h-full min-w-1", MET_BAR)} style={{ flex: "3 1 0" }} />
              <span className={cx("h-full min-w-1", UNKNOWN_BAR)} style={{ flex: "1 1 0" }} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">
              <span className="inline-flex items-center gap-[7px]">
                <i aria-hidden className={cx("size-3.5 rounded-[4px]", MET_BAR)} />3 Met
              </span>
              <span className="inline-flex items-center gap-[7px]">
                <i aria-hidden className={cx("size-3.5 rounded-[4px]", NOT_MET_BAR)} />0 Not met
              </span>
              <span className="inline-flex items-center gap-[7px]">
                <i aria-hidden className={cx("size-3.5 rounded-[4px]", UNKNOWN_BAR)} />1 Unknown
              </span>
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {(
                [
                  ["Industry", "met"],
                  ["Company size", "met"],
                  ["Expansion signal", "met"],
                  ["Hiring signal", "unknown"],
                ] as const
              ).map(([label, result]) => (
                <li key={label} className="flex items-center justify-between gap-3 border-t border-line py-[7px] text-[13.5px] leading-[1.4] first:border-t-0 first:pt-0.5">
                  <span>{label}</span>
                  <ResultChip result={result} />
                </li>
              ))}
            </ul>
            <p className={PANEL_LABEL}>Based on 8 pages from fernhollowfoods.example</p>
          </div>
          <div className={PANEL}>
            <p className={PANEL_TITLE}>Findings</p>
            <div className={FINDING}>
              <p className="m-0 text-[13.5px] leading-normal">“Fernhollow Foods packs chilled ready meals for UK retailers from its site in Shropshire…”</p>
              <p className="m-0 flex items-center gap-1.5 text-[12.5px] font-semibold text-link">
                <Link2 aria-hidden className="size-3.5 shrink-0" />
                /about · Industry
              </p>
            </div>
            <div className={FINDING}>
              <p className="m-0 text-[13.5px] leading-normal">“We will open a second production site in Loughborough in spring 2027.”</p>
              <p className="m-0 flex items-center gap-1.5 text-[12.5px] font-semibold text-link">
                <Link2 aria-hidden className="size-3.5 shrink-0" />
                /news · Expansion signal
              </p>
            </div>
            <div className="flex flex-col gap-1 rounded-[14px] bg-warning-soft p-3 text-[13.5px] leading-[1.45] text-warning">
              <p className="m-0 flex items-start gap-1.5">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>Larchmere Logistics: two pages disagree on the number of employees (320 and 600).</span>
              </p>
              <b className="pl-[22px] text-[12.5px]">Conflict · resolve before scoring</b>
            </div>
          </div>
        </ModuleSample>
      </div>
    </ModuleRow>
  );
}

function Module03() {
  return (
    <ModuleRow>
      <div className="flex md:col-span-6 xl:col-span-4">
        <ModuleText
          index={2}
          title="Messages grounded in what you found"
          text="Drafts reference real findings and your offer. Each one is validated, then waits in a queue until someone on your team reads it and approves it."
        />
      </div>
      <div className="flex md:col-span-6 xl:col-span-8">
        <ModuleSample soon columns="md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className={PANEL}>
            <p className="m-0 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-ink-muted">
              <span>To: Head of Operations, Fernhollow Foods</span>
              <b className="font-semibold text-brand">Validated</b>
            </p>
            <p className="m-0 text-[15.5px] font-semibold text-brand">Why customers leave, before your second site opens</p>
            <p className="m-0 text-sm leading-[1.6] text-ink">
              Hello, your news page says Fernhollow Foods will open a second production site in Loughborough in spring 2027. Before it opens, we can interview your
              current and former customers and report what made them stay or go, in their own words…
            </p>
            <p className="m-0 mt-auto flex gap-1.5">
              <span className={cx(FAKE, "h-9 bg-brand px-4 text-on-brand")}>Approve draft</span>
              <span className={cx(FAKE, "h-9 bg-surface-sunken px-4 text-ink")}>Edit</span>
            </p>
          </div>
          <div className={PANEL}>
            <p className={PANEL_TITLE}>Checks passed</p>
            <TickList
              className="flex-col gap-3 text-sm"
              items={["Every fact links to a finding", "Matches the selected offer", "No guessed email address", "Within length and tone rules"]}
            />
          </div>
        </ModuleSample>
      </div>
    </ModuleRow>
  );
}

/** The three module rows, in order (Module 01, 02, 03). */
export function ModuleSamples() {
  return (
    <section aria-label="Product modules" className="flex flex-col gap-4">
      <Module01 />
      <Module02 />
      <Module03 />
    </section>
  );
}
