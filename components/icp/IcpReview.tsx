"use client";

import Link from "next/link";
import { ArrowRight, Circle, CircleCheck, ClipboardCheck, Gauge, ListChecks, MessageCircleQuestion, TriangleAlert } from "lucide-react";
import { type IcpAnalysis, type IcpVersion } from "@/lib/contracts/icp";
import { missingItems } from "@/lib/ui/niche";
import { ASKED_WHEN_MISSING, SECTION_META } from "@/lib/ui/icp-sections";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Alert } from "@/components/ui/States";
import { SectionEditor } from "./SectionEditor";

const LEVEL: Record<IcpAnalysis["confidence"]["level"], { tone: BadgeTone; label: string; text: string }> = {
  HIGH: { tone: "success", label: "High confidence", text: "Most of the key information is known." },
  MEDIUM: { tone: "info", label: "Medium confidence", text: "Some key information is still missing." },
  LOW: { tone: "warning", label: "Low confidence", text: "Much of the key information is missing." },
};

/** Confidence is computed by code from what is backed. It is never an AI opinion, and its inputs are shown. */
export function ConfidenceCard({ analysis }: { analysis: IcpAnalysis }) {
  const c = analysis.confidence;
  const i = c.inputs;
  const level = LEVEL[c.level];
  const rows: [string, number][] = [
    ["Sections in this ICP", i.sections_total],
    ["Sections with a verified item from your website", i.sections_verified],
    ["Sections with something from you", i.sections_from_you],
    ["Sections not known", i.sections_missing],
    ["Items verified on your website", i.items_verified],
    ["Items from you", i.items_from_you],
  ];
  return (
    <Card aria-labelledby="confidence-heading" className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="confidence-heading" className="text-lg">
          How well backed and how complete this ICP is
        </h3>
        <Badge tone={level.tone} icon={Gauge} label={level.label} description={level.text} />
      </div>
      <p className="text-3xl font-semibold text-ink">
        {c.score}
        <span className="text-base font-normal text-muted-aa"> out of 100</span>
      </p>
      <div aria-hidden className="h-2 w-full overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-primary" style={{ width: `${c.score}%` }} />
      </div>
      <p className="text-sm text-ink">{c.explanation}</p>
      {c.breakdown ? (
        <div>
          <h4 className="mb-2 text-sm font-medium text-ink">Where the points come from</h4>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            {c.breakdown.parts.map((p) => (
              <div key={p.key} className="contents">
                <dt className="text-muted-aa">
                  {p.label}: {p.filled} of {p.of}
                </dt>
                <dd className="text-right font-medium text-ink">
                  {p.points} of {p.max} points
                </dd>
              </div>
            ))}
            <div className="contents">
              <dt className="border-t border-line pt-1 font-medium text-ink">Total</dt>
              <dd className="border-t border-line pt-1 text-right font-semibold text-ink">{c.score} of 100</dd>
            </div>
          </dl>
          {c.breakdown.missing_required.length > 0 ? (
            <p className="mt-3 rounded-control border border-line bg-background p-3 text-sm text-ink">
              Still to fill in to raise the score and to continue: <span className="font-medium">{c.breakdown.missing_required.join(", ")}</span>.
            </p>
          ) : null}
        </div>
      ) : (
        <div>
          <h4 className="mb-2 text-sm font-medium text-ink">What this is based on</h4>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            {rows.map(([k, n]) => (
              <div key={k} className="contents">
                <dt className="text-muted-aa">{k}</dt>
                <dd className="text-right font-medium text-ink">{n}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <details className="rounded-control border border-line bg-background p-3">
        <summary className="min-h-6 cursor-pointer text-sm font-medium text-ink">How this is calculated</summary>
        <div className="mt-2 space-y-2 text-sm text-muted-aa">
          <p>The number is worked out by code from the points above. No AI decides it.</p>
          <p className="text-ink">Score = 60 × required fields filled ÷ 5 + 20 × detail sections found ÷ 6 + 20 × share of items verified on your website</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>The five required fields are what you sell, customer industries, customer countries, your niche and the company size.</li>
            <li>The six detail sections are customer type, customer problems, results wanted, buying triggers, objections and how they buy. They count only when found.</li>
            <li>The verified share is verified items divided by verified items plus items from you.</li>
            <li>High is 80 or more with every required field filled and at least three detail sections, medium is 50 or more, and low is anything below.</li>
          </ul>
        </div>
      </details>
    </Card>
  );
}

/** What the site did not state and the user has not supplied. Answering a question saves a From you value as a new version. */
export function MissingCard({ version, analysis, canEdit, onSaved }: { version: IcpVersion; analysis: IcpAnalysis; canEdit: boolean; onSaved: (v: IcpVersion) => void }) {
  const items = analysis.missing.filter((m) => ASKED_WHEN_MISSING.includes(m.section)).sort((a, b) => Number(b.critical) - Number(a.critical));
  if (items.length === 0) {
    return (
      <Alert tone="success" title="Nothing important is missing">
        Every section has a value, from your website or from you.
      </Alert>
    );
  }
  return (
    <Card aria-labelledby="missing-heading" className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MessageCircleQuestion aria-hidden className="size-5 text-secondary" />
        <h3 id="missing-heading" className="text-lg">
          What we still need from you
        </h3>
      </div>
      <p className="text-sm text-muted-aa">Your website does not say these things. Anything you answer is saved as a new version and marked From you.</p>
      <ul className="space-y-4">
        {items.map((m) => (
          <li key={m.section} className="rounded-control border border-line bg-background p-3">
            <p className="mb-2 flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
              {SECTION_META[m.section].title}
              {m.critical ? <Badge tone="warning" icon={TriangleAlert} label="Needed for research" description="Research stays off until this is filled in." /> : <span className="text-muted-aa">Optional</span>}
            </p>
            {canEdit ? (
              <SectionEditor version={version} section={m.section} label={m.question} submitLabel="Save my answer" onSaved={onSaved} />
            ) : (
              <p className="text-sm text-muted-aa">{m.question} Ask an admin to answer.</p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const KIND_TITLE = { must_have: "Must have", good_to_have: "Good to have", disqualifying: "Rules a company out" } as const;

/** Qualification criteria built by code from the fields above. */
export function QualificationCard({ analysis, missing = null }: { analysis: IcpAnalysis; missing?: string | null }) {
  const kinds = ["must_have", "good_to_have", "disqualifying"] as const;
  return (
    <Card aria-labelledby="qual-heading" className="space-y-4">
      <div className="flex items-center gap-3">
        <ListChecks aria-hidden className="size-5 text-secondary" />
        <h3 id="qual-heading" className="text-lg">
          How a company qualifies
        </h3>
      </div>
      <p className="text-sm text-muted-aa">Built by code from the sections above. Scoring and company discovery use these rules. Edit a section and they change.</p>
      {analysis.qualification.length === 0 ? <p className="text-sm text-muted-aa">No rules yet. Fill in the customer industries and countries.</p> : null}
      {kinds.map((k) => {
        const rows = analysis.qualification.filter((q) => q.kind === k);
        if (rows.length === 0) return null;
        return (
          <div key={k}>
            <h4 className="mb-1 text-sm font-medium text-ink">{KIND_TITLE[k]}</h4>
            <ul className="space-y-1 text-sm text-ink">
              {rows.map((q) => (
                <li key={`${q.criterion}-${q.text}`} className="rounded-control border border-line bg-background px-3 py-2">
                  {q.text}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {analysis.missing.some((m) => m.critical) ? null : missing ? (
        <div className="space-y-2 border-t border-line pt-4">
          <button type="button" disabled aria-describedby="offers-blocked" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-primary bg-primary px-5 text-sm font-medium text-white opacity-60 disabled:cursor-not-allowed">
            Continue to offers
            <ArrowRight aria-hidden className="size-4" />
          </button>
          <p id="offers-blocked" className="text-sm text-muted-aa">
            {missing}. See Required before you continue above.
          </p>
        </div>
      ) : (
        <div className="border-t border-line pt-4">
          <Link href="/offers" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-primary bg-primary px-5 no-underline text-sm font-medium text-white transition-colors hover:border-secondary hover:bg-secondary">
            Continue to offers
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      )}
    </Card>
  );
}

/** Fixed recommendations chosen by what is missing. They are templates, not AI text. */
export function ValidationCard({ analysis }: { analysis: IcpAnalysis }) {
  if (analysis.validation.length === 0) return null;
  return (
    <Card aria-labelledby="validation-heading" className="space-y-3">
      <div className="flex items-center gap-3">
        <ClipboardCheck aria-hidden className="size-5 text-secondary" />
        <h3 id="validation-heading" className="text-lg">
          Ways to check this ICP
        </h3>
      </div>
      <ul className="space-y-2">
        {analysis.validation.map((v) => (
          <li key={v.id} className="flex gap-2 text-sm text-ink">
            <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>{v.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** What must be filled in before offers and company search. Ticked when done; the same rule the server applies. */
export function RequiredChecklist({ criteria }: { criteria: IcpVersion["criteria"] }) {
  const m = missingItems(criteria);
  const rows: { label: string; done: boolean; text: string }[] = [
    { label: "Niche", done: !m.niche, text: criteria.niche ?? "Not chosen yet" },
    { label: "Company size", done: !m.size, text: !m.size ? `${criteria.employees_min?.toLocaleString("en-GB")} to ${criteria.employees_max?.toLocaleString("en-GB")} employees` : "Not chosen yet" },
  ];
  return (
    <Card aria-labelledby="required-heading" className="space-y-3">
      <h3 id="required-heading" className="text-lg">
        Required before you continue
      </h3>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start gap-2 text-sm text-ink">
            {r.done ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /> : <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-aa" />}
            <span className="break-words">
              <span className="font-medium">{r.label}</span>: {r.text}
              <span className="sr-only">{r.done ? " (done)" : " (still needed)"}</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
