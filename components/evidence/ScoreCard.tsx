import { CircleCheck, CircleHelp, CircleX, FileUp, type LucideIcon } from "lucide-react";
import type { FindingView, ScoreResult } from "@/lib/contracts/evidence";
import type { CriterionResult } from "@/lib/contracts/status";
import { criterionName, findingAnchor, noScoreFallbackReason, noScoreHeadline, RESULT_WORDS, summarySpoken, summaryText } from "@/lib/ui/evidence";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

const RESULT_STYLE: Record<CriterionResult, { tone: BadgeTone; icon: LucideIcon }> = {
  MET: { tone: "success", icon: CircleCheck },
  NOT_MET: { tone: "danger", icon: CircleX },
  UNKNOWN: { tone: "neutral", icon: CircleHelp },
};

/** Result of one criterion: icon, words and an explanation, never colour alone. */
function Criterion({ criterion, findings }: { criterion: NonNullable<ScoreResult["score"]>["criteria"][number]; findings: FindingView[] }) {
  const style = RESULT_STYLE[criterion.result];
  const words = RESULT_WORDS[criterion.result];
  const facts = criterion.fact_ids.map((id) => ({ id, finding: findings.find((f) => f.id === id) }));
  const fromFile = criterion.basis === "USER_SUPPLIED";
  return (
    <li className="space-y-2 rounded-control border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-medium text-ink">{criterionName(criterion.id)}</h4>
        <Badge tone={style.tone} icon={style.icon} label={words.label} description={words.hint} />
        {fromFile ? <Badge tone="neutral" icon={FileUp} label="From your file" description="Decided by the number in your own file. We have not checked it on a website." /> : null}
      </div>
      <p className="text-sm text-ink">{criterion.explanation}</p>
      {facts.length > 0 ? (
        <p className="text-xs text-muted-aa">
          Based on:{" "}
          {facts.map(({ id, finding }, i) => (
            <span key={id}>
              {i > 0 ? ", " : null}
              {finding ? (
                <a href={`#${findingAnchor(id)}`} className="font-medium">
                  {finding.claim}
                </a>
              ) : (
                <span>fact {id}</span>
              )}
            </span>
          ))}
        </p>
      ) : fromFile ? (
        <p className="text-xs text-muted-aa">Based on: the number in your own file.</p>
      ) : criterion.result === "UNKNOWN" ? (
        <p className="text-xs text-muted-aa">No fact we can cite decided this.</p>
      ) : null}
    </li>
  );
}

/** Score card: summary counts, one row per criterion; or the plain reason there is no score (AC15 to AC18, AC24). */
export function ScoreCard({ result, findings }: { result: ScoreResult; findings: FindingView[] }) {
  if (result.status !== "SCORED" || !result.score) {
    const reason = result.reason?.trim() ? result.reason : noScoreFallbackReason(result.status);
    return (
      <div className="space-y-2" data-score-state={result.status}>
        <p className="text-base font-medium text-ink">{noScoreHeadline(result.status)}</p>
        <p className="max-w-2xl text-sm text-muted-aa">{reason}</p>
        {result.status !== "NOT_RESEARCHED" ? (
          <p className="text-sm text-muted-aa">
            {result.usable_facts} usable verified {result.usable_facts === 1 ? "fact" : "facts"} so far. No score means no draft: we do not guess.
          </p>
        ) : null}
      </div>
    );
  }
  const { summary, criteria } = result.score;
  return (
    <div className="space-y-4" data-score-state="SCORED">
      <div>
        <p className="text-xl font-semibold text-ink">
          <span aria-hidden>{summaryText(summary)}</span>
          <span className="sr-only">Score summary: {summarySpoken(summary)}</span>
        </p>
        <p className="mt-1 text-sm text-muted-aa">
          Decided by code from {result.usable_facts} verified {result.usable_facts === 1 ? "fact" : "facts"}, not by the AI. Unknown means we could not tell. It is never counted as not met.
        </p>
      </div>
      <ul aria-label="Criteria" className="space-y-3">
        {criteria.map((c) => (
          <Criterion key={c.id} criterion={c} findings={findings} />
        ))}
      </ul>
    </div>
  );
}
