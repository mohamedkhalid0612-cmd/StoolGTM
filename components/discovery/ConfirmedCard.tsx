import { Building2 } from "lucide-react";
import type { ImportRowResult } from "@/lib/contracts/status";
import { researchStartedText, type ConfirmOutcome } from "@/lib/ui/discovery";
import { removedLine } from "@/lib/ui/discover-cr012";
import { IMPORT_SWATCH, type Swatch } from "@/lib/ui/chart-palette";
import { cx } from "@/lib/ui/cx";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { ActionButton } from "./ActionButton";
import { BlockTitle, DCard } from "./DCard";

/** A company the server has not decided yet (a half-finished confirmation): solid pale grey, like the "cancelled" status. */
const NOT_PROCESSED: Swatch = { className: "pat-solid [--sw:var(--p-chart-6)]", pattern: "solid", words: "solid pale grey" };

const swatchFor = (result: string): Swatch => IMPORT_SWATCH[result as ImportRowResult] ?? NOT_PROCESSED;

/**
 * "Shortlist confirmed" (Find companies board, choice R1): the figure (research started), a hatched bar by result with today's lines as the key, and the link to
 * the companies. The key lines say "Added: 22", "Already on your list, not added again: 2" and so on; "Removed: n" counts the companies you removed and the ones the
 * contact check removed (choice X1). Everything is counted from the candidates, so it is right again after a reload.
 * The heading takes focus after the confirmation (`headingRef`), so screen readers start here.
 */
export function ConfirmedCard({ outcome, headingRef }: { outcome: ConfirmOutcome; headingRef: React.Ref<HTMLHeadingElement> }) {
  const parts = outcome.results.map((r) => ({ key: r.result, label: r.label, count: r.count, swatch: swatchFor(r.result) }));
  return (
    <DCard labelledBy="done-h" className="gap-3">
      <h2 id="done-h" ref={headingRef} tabIndex={-1} className="m-0 text-card-title font-medium text-ink outline-none">
        Shortlist confirmed
      </h2>
      <KpiLine>
        <KpiValue value={outcome.researchStarted} />
        <span className="text-[13px] text-ink-muted">{researchStartedText(outcome.researchStarted)}</span>
      </KpiLine>
      <BlockTitle>What happened to each company</BlockTitle>
      <StackedBar
        label="What happened to each company"
        summary={`What happened to each company: ${parts.map((p) => `${p.label} ${p.count}`).join(", ")}.`}
        parts={parts}
        legend={false}
      />
      <ul aria-label="What happened to each company, key" className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13.5px]">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px]", p.swatch.className)} />
            {p.label}: {p.count}
          </li>
        ))}
        {outcome.removed > 0 ? (
          <li className="flex items-center gap-2">
            <span aria-hidden className="size-3.5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1.5px_var(--p-ink-subtle)]" />
            {removedLine(outcome.removed)}
          </li>
        ) : null}
      </ul>
      <div className="mt-auto pt-1">
        <ActionButton href="/companies" icon={Building2}>
          See your companies
        </ActionButton>
      </div>
    </DCard>
  );
}
