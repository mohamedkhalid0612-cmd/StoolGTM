import { CircleCheck, CircleHelp, CircleX, FileUp, type LucideIcon } from "lucide-react";
import type { FindingView, ScoreResult } from "@/lib/contracts/evidence";
import type { CriterionResult } from "@/lib/contracts/status";
import { criterionName, findingAnchor, noScoreFallbackReason, noScoreHeadline, RESULT_WORDS, SCORE_SWATCH, summarySpoken, summaryText } from "@/lib/ui/evidence";
import { cx } from "@/lib/ui/cx";
import type { BadgeTone } from "@/components/ui/Badge";
import { Chip } from "@/components/ui/Chip";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { StackedBar } from "@/components/ui/charts/StackedBar";

const RESULT_STYLE: Record<CriterionResult, { tone: BadgeTone; icon: LucideIcon }> = {
  MET: { tone: "success", icon: CircleCheck },
  NOT_MET: { tone: "danger", icon: CircleX },
  UNKNOWN: { tone: "neutral", icon: CircleHelp },
};

const ORDER: CriterionResult[] = ["MET", "NOT_MET", "UNKNOWN"];

/** Result of one criterion: icon, words and an explanation, never colour alone. */
function Criterion({ criterion, findings }: { criterion: NonNullable<ScoreResult["score"]>["criteria"][number]; findings: FindingView[] }) {
  const style = RESULT_STYLE[criterion.result];
  const words = RESULT_WORDS[criterion.result];
  const facts = criterion.fact_ids.map((id) => ({ id, finding: findings.find((f) => f.id === id) }));
  const fromFile = criterion.basis === "USER_SUPPLIED";
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-sunken px-4 py-3.5">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2.5">
        <h4 className="m-0 text-[15px] leading-[normal] font-semibold">{criterionName(criterion.id)}</h4>
        <span className="flex flex-wrap items-center gap-x-1.5">
          <Chip tone={style.tone} icon={style.icon} label={words.label} description={words.hint} />
          {fromFile ? <Chip tone="neutral" icon={FileUp} label="From your file" description="Decided by the number in your own file. We have not checked it on a website." /> : null}
        </span>
      </div>
      <p className="m-0 text-sm leading-[1.55] text-ink">{criterion.explanation}</p>
      {facts.length > 0 ? (
        <p className="m-0 text-[12.5px] leading-normal text-pretty text-ink-muted">
          Based on:{" "}
          {facts.map(({ id, finding }, i) => (
            <span key={id}>
              {i > 0 ? ", " : null}
              {finding ? (
                <a href={`#${findingAnchor(id)}`} className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-[3px]">
                  {finding.claim}
                </a>
              ) : (
                <span>fact {id}</span>
              )}
            </span>
          ))}
        </p>
      ) : fromFile ? (
        <p className="m-0 text-[12.5px] leading-normal text-ink-muted">Based on: the number in your own file.</p>
      ) : criterion.result === "UNKNOWN" ? (
        <p className="m-0 text-[12.5px] leading-normal text-ink-muted">No fact we can cite decided this.</p>
      ) : null}
    </li>
  );
}

/**
 * Score card: the summary line, a met / not met / unknown bar (Company choice S1), one box per criterion; or the plain reason
 * there is no score (AC15 to AC18, AC24). The score is decided by code from cited facts, never by the AI.
 */
export function ScoreCard({ result, findings }: { result: ScoreResult; findings: FindingView[] }) {
  if (result.status !== "SCORED" || !result.score) {
    const reason = result.reason?.trim() ? result.reason : noScoreFallbackReason(result.status);
    return (
      <div className="flex flex-col gap-1.5 rounded-2xl bg-surface-sunken px-4 py-3.5" data-score-state={result.status}>
        <b className="text-base font-semibold text-pretty">{noScoreHeadline(result.status)}</b>
        <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">{reason}</p>
        {result.status !== "NOT_RESEARCHED" ? (
          <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">
            {result.usable_facts} usable verified {result.usable_facts === 1 ? "fact" : "facts"} so far. We do not guess a score.
          </p>
        ) : null}
      </div>
    );
  }
  const { summary, criteria } = result.score;
  const counts: Record<CriterionResult, number> = { MET: summary.met, NOT_MET: summary.not_met, UNKNOWN: summary.unknown };
  const parts = ORDER.map((r) => ({ key: r, label: RESULT_WORDS[r].label, count: counts[r], swatch: SCORE_SWATCH[r] }));
  const total = summary.met + summary.not_met + summary.unknown;
  return (
    <div className="flex flex-col gap-3.5" data-score-state="SCORED">
      <p className="m-0 text-2xl leading-[normal] font-semibold tracking-[-0.01em]">
        <span aria-hidden>{summaryText(summary)}</span>
        <span className="sr-only">Score summary: {summarySpoken(summary)}</span>
      </p>
      <div className="flex flex-col gap-3.5">
        <StackedBar parts={parts} label="Score summary" summary={`Score summary: ${summarySpoken(summary)}, out of ${total} criteria.`} legend={false} />
        <ul aria-label="Score summary, key" className="m-0 mt-2.5 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] leading-[normal]">
          {parts.map((p) => (
            <li key={p.key} className="inline-flex items-center gap-[7px]">
              <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-ink)_18%,transparent)]", p.swatch.className)} />
              <span>
                <b className="font-semibold tabular-nums">{p.count}</b> {p.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">
        Decided by code from {result.usable_facts} verified {result.usable_facts === 1 ? "fact" : "facts"}, not by the AI. Unknown means we could not tell. It is never counted as not met.
      </p>
      <ChartTable
        className="max-w-[420px]"
        caption="Score against your ICP, by result"
        columns={[
          { key: "result", header: "Result" },
          { key: "count", header: "Criteria", numeric: true },
        ]}
        rows={parts.map((p) => ({ result: p.label, count: p.count }))}
      />
      <ul aria-label="Criteria" className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 md:grid-cols-2">
        {criteria.map((c) => (
          <Criterion key={c.id} criterion={c} findings={findings} />
        ))}
      </ul>
    </div>
  );
}
