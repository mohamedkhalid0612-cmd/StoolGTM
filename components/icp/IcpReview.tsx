"use client";

import { ArrowRight, Check, Circle, ClipboardCheck, Gauge, ListChecks, MessageCircleQuestion, TriangleAlert } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { type IcpAnalysis, type IcpVersion } from "@/lib/contracts/icp";
import { missingItems } from "@/lib/ui/niche";
import { ASKED_WHEN_MISSING, SECTION_META } from "@/lib/ui/icp-sections";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { Notice, PrimaryButton, SwatchBar, TipChip, type ChipTone } from "./parts";
import { SectionEditor } from "./SectionEditor";

/** The line under "Nothing important is missing" (ICP choice W2): it checks only what you sell, customer industries and customer countries. */
export const NOTHING_MISSING_LINE = "What you sell, your customer industries and your customer countries all have a value.";

const LEVEL: Record<IcpAnalysis["confidence"]["level"], { tone: ChipTone; label: string; text: string }> = {
  HIGH: { tone: "ok", label: "High confidence", text: "Most of the key information is known." },
  MEDIUM: { tone: "info", label: "Medium confidence", text: "Some key information is still missing." },
  LOW: { tone: "warn", label: "Low confidence", text: "Much of the key information is missing." },
};

/** One fill per part of the confidence score (ICP choice K1): hatched dark teal, hatched jade, dotted jade. Never colour alone. */
const PART_FILL: Record<"required" | "details" | "backing", string> = {
  required: "hatch",
  details: "hatch-soft",
  backing: "pat-dots [--sw:var(--p-chart-2)]",
};

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** A card title with a small icon in the link colour, as on the boards. The icon is decoration. */
function IconTitle({ icon: Icon, children }: { icon: typeof Gauge; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2.5">
      <Icon aria-hidden className="size-5 shrink-0 text-link" />
      {children}
    </span>
  );
}

/** Confidence is computed by code from what is backed. It is never an AI opinion, and its inputs are shown. */
export function ConfidenceCard({ analysis }: { analysis: IcpAnalysis }) {
  const c = analysis.confidence;
  const i = c.inputs;
  const level = LEVEL[c.level];
  const parts = c.breakdown?.parts ?? [];
  const spoken = `Where the points come from: ${parts.map((p) => `${lowerFirst(p.label)} ${p.filled} of ${p.of}, ${p.points} of ${p.max} points`).join("; ")}.`;
  const rows: [string, number][] = [
    ["Sections in this ICP", i.sections_total],
    ["Sections with a verified item from your website", i.sections_verified],
    ["Sections with something from you", i.sections_from_you],
    ["Sections not known", i.sections_missing],
    ["Items verified on your website", i.items_verified],
    ["Items from you", i.items_from_you],
  ];
  return (
    <BentoCard title="How well backed and how complete this ICP is" titleAs="h3">
      <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
        <div className="flex flex-col items-start gap-3">
          <div className="flex flex-col gap-1.5">
            <KpiLine>
              <KpiValue value={c.score} />
            </KpiLine>
            <span className="text-sm text-ink-muted">out of 100</span>
          </div>
          <TipChip tone={level.tone} icon={Gauge} label={level.label} description={level.text} />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <p className="m-0 text-sm leading-[1.55] text-ink">{c.explanation}</p>
          {c.breakdown ? (
            <>
              <p className="mt-1 mb-0 text-sm font-semibold text-ink">Where the points come from</p>
              <div role="img" aria-label={spoken} className="flex flex-col gap-3.5">
                {parts.map((p) => (
                  <SwatchBar key={p.key} label={`${p.label}: ${p.filled} of ${p.of}`} valueText={`${p.points} of ${p.max}`} pct={p.max > 0 ? (p.points / p.max) * 100 : 0} swatchClass={PART_FILL[p.key]} />
                ))}
              </div>
              <p className="m-0 text-[13.5px] text-ink-muted">
                Total: <b className="font-semibold text-ink">{c.score} of 100</b>
              </p>
              <ChartTable
                caption="Where the points come from"
                columns={[
                  { key: "part", header: "Part" },
                  { key: "points", header: "Points", numeric: true },
                ]}
                rows={[...parts.map((p) => ({ part: `${p.label}: ${p.filled} of ${p.of}`, points: `${p.points} of ${p.max}` })), { part: "Total", points: `${c.score} of 100` }]}
              />
              {c.breakdown.missing_required.length > 0 ? (
                <p className="m-0 rounded-[14px] bg-surface-sunken px-3.5 py-3 text-sm leading-normal text-ink shadow-[inset_0_0_0_1px_var(--p-line)]">
                  Still to fill in to raise the score and to continue: <b className="font-semibold">{c.breakdown.missing_required.join(", ")}</b>.
                </p>
              ) : null}
            </>
          ) : (
            <div>
              <h4 className="mb-2 text-sm font-semibold text-ink">What this is based on</h4>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                {rows.map(([k, n]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-muted">{k}</dt>
                    <dd className="m-0 text-right font-medium text-ink">{n}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <details className="rounded-[14px] px-3.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
            <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-link">How this is calculated</summary>
            <div className="flex flex-col gap-2 pb-3.5 text-[13.5px] leading-normal text-ink-muted">
              <p className="m-0">The number is worked out by code from the points above. No AI decides it.</p>
              <p className="m-0 text-ink">Score = 60 × required fields filled ÷ 5 + 20 × detail sections found ÷ 6 + 20 × share of items verified on your website</p>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px]">
                <li>The five required fields are what you sell, customer industries, customer countries, your niche and the company size.</li>
                <li>The six detail sections are customer type, customer problems, results wanted, buying triggers, objections and how they buy. They count only when found.</li>
                <li>The verified share is verified items divided by verified items plus items from you.</li>
                <li>High is 80 or more with every required field filled and at least three detail sections, medium is 50 or more, and low is anything below.</li>
              </ul>
            </div>
          </details>
        </div>
      </div>
    </BentoCard>
  );
}

/** What the site did not state and the user has not supplied. Answering a question saves a From you value as a new version. */
/** The missing sections we ask about, most important first. */
export function askedMissing(analysis: IcpAnalysis) {
  return analysis.missing.filter((m) => ASKED_WHEN_MISSING.includes(m.section)).sort((a, b) => Number(b.critical) - Number(a.critical));
}

export function MissingCard({ version, analysis, canEdit, onSaved }: { version: IcpVersion; analysis: IcpAnalysis; canEdit: boolean; onSaved: (v: IcpVersion) => void }) {
  const items = askedMissing(analysis);
  if (items.length === 0) {
    return (
      <Notice tone="ok" title="Nothing important is missing">
        {NOTHING_MISSING_LINE}
      </Notice>
    );
  }
  return (
    <BentoCard title={<IconTitle icon={MessageCircleQuestion}>What we still need from you</IconTitle>} titleAs="h3" description="Your website does not say these things. Anything you answer is saved as a new version and marked From you.">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((m) => (
          <li key={m.section} className="flex min-w-0 flex-col gap-2.5 rounded-[16px] bg-surface-sunken p-3.5 [&_input]:bg-surface [&_textarea]:bg-surface">
            <p className="m-0 flex flex-wrap items-center gap-2 text-[14.5px] font-semibold text-ink">
              {SECTION_META[m.section].title}
              {m.critical ? <TipChip tone="warn" icon={TriangleAlert} label="Needed for research" description="Research stays off until this is filled in." /> : <span className="font-normal text-ink-muted">Optional</span>}
            </p>
            {canEdit ? (
              <SectionEditor version={version} section={m.section} label={m.question} submitLabel="Save my answer" onSaved={onSaved} />
            ) : (
              <p className="m-0 text-sm text-ink-muted">{m.question} Ask an admin to answer.</p>
            )}
          </li>
        ))}
      </ul>
    </BentoCard>
  );
}

const KIND_TITLE = { must_have: "Must have", good_to_have: "Good to have", disqualifying: "Rules a company out" } as const;
const KIND_LOOK = {
  must_have: "bg-surface text-brand shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-brand)_35%,transparent)]",
  good_to_have: "bg-surface text-info shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-info)_35%,transparent)]",
  disqualifying: "bg-warning-soft text-warning",
} as const;

/** Qualification criteria built by code from the fields above. */
export function QualificationCard({ analysis, missing = null }: { analysis: IcpAnalysis; missing?: string | null }) {
  const kinds = ["must_have", "good_to_have", "disqualifying"] as const;
  return (
    <BentoCard title={<IconTitle icon={ListChecks}>How a company qualifies</IconTitle>} titleAs="h3" description="Built by code from the sections above. Scoring and company discovery use these rules. Edit a section and they change.">
      {analysis.qualification.length === 0 ? <p className="m-0 text-sm text-ink-muted">No rules yet. Fill in the customer industries and countries.</p> : null}
      {analysis.qualification.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm text-ink">
          {kinds.flatMap((k) =>
            analysis.qualification
              .filter((q) => q.kind === k)
              .map((q) => (
                <li key={`${k}-${q.criterion}-${q.text}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[12px] bg-surface-sunken px-3 py-2.5 leading-[1.45]">
                  <span className={cx("inline-flex h-[26px] items-center rounded-full px-2.5 text-xs font-bold whitespace-nowrap", KIND_LOOK[k])}>{KIND_TITLE[k]}</span>
                  <span className="min-w-0 flex-[1_1_220px]">{q.text}</span>
                </li>
              )),
          )}
        </ul>
      ) : null}
      {analysis.missing.some((m) => m.critical) ? null : missing ? (
        <div className="mt-auto flex flex-col items-start gap-2 border-t border-line pt-4">
          <PrimaryButton disabled aria-describedby="offers-blocked" trailingIcon={ArrowRight}>
            Continue to offers
          </PrimaryButton>
          <p id="offers-blocked" className="m-0 text-sm text-ink-muted">
            {missing}. See Required before you continue above.
          </p>
        </div>
      ) : (
        <div className="mt-auto border-t border-line pt-4">
          <PrimaryButton href="/offers" trailingIcon={ArrowRight}>
            Continue to offers
          </PrimaryButton>
        </div>
      )}
    </BentoCard>
  );
}

/** Fixed recommendations chosen by what is missing. They are templates, not AI text. */
export function ValidationCard({ analysis }: { analysis: IcpAnalysis }) {
  if (analysis.validation.length === 0) return null;
  return (
    <BentoCard title={<IconTitle icon={ClipboardCheck}>Ways to check this ICP</IconTitle>} titleAs="h3">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {analysis.validation.map((v) => (
          <li key={v.id} className="flex gap-2.5 text-sm leading-normal text-ink">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.4} />
            <span>{v.text}</span>
          </li>
        ))}
      </ul>
    </BentoCard>
  );
}

/** What must be filled in before offers and company search. Ticked when done; the same rule the server applies. */
export function RequiredChecklist({ criteria, nothingMissing = false }: { criteria: IcpVersion["criteria"]; nothingMissing?: boolean }) {
  const m = missingItems(criteria);
  const rows: { label: string; done: boolean; text: string }[] = [
    { label: "Niche", done: !m.niche, text: criteria.niche ?? "Not chosen yet" },
    { label: "Company size", done: !m.size, text: criteria.employee_size_mode === "role_selection" ? "Used for contact selection" : !m.size ? `${criteria.employees_min?.toLocaleString("en-GB")} to ${criteria.employees_max?.toLocaleString("en-GB")} employees` : "Not chosen yet" },
  ];
  const tile = "flex min-w-0 items-start gap-3 rounded-[16px] px-4 py-3.5";
  return (
    <BentoCard title="Required before you continue" titleAs="h3">
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {rows.map((r) => (
          <li key={r.label} className={cx(tile, r.done ? "shadow-[inset_0_0_0_1px_var(--p-line)]" : "outline-[1.5px] -outline-offset-[1.5px] outline-line-strong outline-dashed")}>
            <span aria-hidden className={cx("flex size-8 shrink-0 items-center justify-center rounded-full", r.done ? "bg-success-soft text-success" : "bg-surface-sunken text-ink-muted")}>
              {r.done ? <Check className="size-4" strokeWidth={2.6} /> : <Circle className="size-4" />}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 text-[13.5px] leading-[1.45] break-words text-ink-muted">
              <b className="text-sm font-semibold text-ink">{r.label}</b>
              <span>{r.text}</span>
              <span className="sr-only">{r.done ? " (done)" : " (still needed)"}</span>
            </span>
          </li>
        ))}
        {nothingMissing ? (
          <li className={cx(tile, "bg-accent-soft")}>
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
              <Check className="size-4" strokeWidth={2.6} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 text-[13.5px] leading-[1.45] text-ink-muted">
              <b className="text-sm font-semibold text-ink">Nothing important is missing</b>
              <span>{NOTHING_MISSING_LINE}</span>
            </span>
          </li>
        ) : null}
      </ul>
    </BentoCard>
  );
}
