import { Check, ExternalLink, Minus, RotateCcw, X } from "lucide-react";
import { AUTOPILOT_LEAD_SCORE_CUTOFF, type Candidate } from "@/lib/contracts/discovery";
import { cx } from "@/lib/ui/cx";
import { fitChips, fitCountText, qualifiedLeadScore, removalReason, gateResultLabel, safeHttpUrl, sourceHost } from "@/lib/ui/discovery";
import { gateTone } from "@/lib/ui/discover-cr012";
import { REMOVED_CANDIDATE_SENTENCE } from "@/lib/ui/status-text";
import { ActionButton } from "./ActionButton";
import { Chip } from "./Chip";

/**
 * The shortlist, as the Find companies board draws it (choice M1: everything visible on phones). From 768 px it is a table, Rank | Company, quote and source |
 * How it matches your criteria | the action, and below 768 px one card per company with the same content and the same buttons. Both are in the page and CSS
 * shows one of them, so there is no layout jump and no script decides.
 *
 *   <CandidateList label="Shortlist, best match first" candidates={shown} canEdit pendingIds={pending} showOutcome={false} onToggle={toggle} />
 *
 * Name, domain and quote come from a search result and are untrusted: React renders them as text, never as HTML, and the source link is only made when
 * the URL is a plain http(s) URL. Remove and Bring back are offered only while the shortlist waits (`canEdit`: admin, not stale, not confirmed). After
 * the confirmation (`showOutcome`) the last column says what the gates decided for each company.
 */
interface RowProps {
  candidate: Candidate;
  canEdit: boolean;
  pending: boolean;
  /** After the confirmation: show what the gates decided instead of the remove button. */
  showOutcome: boolean;
  onToggle: (c: Candidate) => void;
}

const REMOVED_BG = "bg-[color-mix(in_srgb,var(--p-surface-sunken)_55%,var(--p-surface))]";

function Name({ c }: { c: Candidate }) {
  return (
    <div className="min-w-0">
      <span className={cx("block text-[14.5px] leading-snug font-semibold [overflow-wrap:anywhere]", c.removed && "text-ink-muted line-through")}>{c.name}</span>
      <span className="mt-0.5 block text-[12.5px] text-ink-muted [overflow-wrap:anywhere]">
        {c.domain}
        <span aria-hidden> · </span>
        <span className="sr-only">, </span>
        {c.country ?? "Country not shown"}
      </span>
    </div>
  );
}

function Quote({ c }: { c: Candidate }) {
  const href = safeHttpUrl(c.source_url);
  const host = sourceHost(c.source_url);
  return (
    <figure className="m-0 flex flex-col gap-0.5 rounded-[14px] bg-surface-sunken px-3 pt-2.5 pb-0.5">
      <blockquote className="m-0 text-[13px] leading-normal text-ink [overflow-wrap:anywhere]">&ldquo;{c.quote}&rdquo;</blockquote>
      <figcaption>
        {href && host ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-[5px] text-[12.5px] font-semibold [overflow-wrap:anywhere]">
            Source: {host}
            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span className="block pt-1.5 pb-2.5 text-xs text-ink-muted">Source link not shown because the address is not a normal web address.</span>
        )}
      </figcaption>
    </figure>
  );
}

/** The checks as a list: a tick or a dash plus words, never colour alone. */
function FitList({ c }: { c: Candidate }) {
  return (
    <ul aria-label={`Why ${c.name} matches`} className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px] leading-snug">
      {fitChips(c).map((chip) => (
        <li key={chip.key} title={`Looked for: ${chip.value}`} className={cx("flex items-start gap-1.5", chip.matched ? "text-ink" : "text-ink-muted")}>
          {chip.matched ? <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" strokeWidth={2.4} /> : <Minus aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={2.4} />}
          <span>
            {chip.label}
            {chip.seen ? <em className="font-normal text-ink-muted not-italic"> ({chip.seen})</em> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The same checks as pills (phones). */
function FitChips({ c }: { c: Candidate }) {
  return (
    <ul aria-label={`Why ${c.name} matches`} className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {fitChips(c).map((chip) => (
        <li
          key={chip.key}
          title={`Looked for: ${chip.value}`}
          className={cx(
            "inline-flex flex-wrap items-center gap-x-[5px] gap-y-0.5 rounded-[14px] px-2.5 py-[5px] text-xs leading-snug font-medium",
            chip.matched ? "bg-accent-soft text-brand" : "bg-surface text-ink-muted shadow-[inset_0_0_0_1px_var(--p-line-strong)]",
          )}
        >
          {chip.matched ? <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2.4} /> : <Minus aria-hidden className="size-3.5 shrink-0" strokeWidth={2.4} />}
          <span>{chip.label}</span>
          {chip.seen ? <em className="font-normal text-ink-muted not-italic">({chip.seen})</em> : null}
        </li>
      ))}
    </ul>
  );
}

/** The overall qualified lead score of one company (the share of criteria matched times Laya's reachability), shown only when Laya has an estimate. */
function QualifiedScore({ c }: { c: Candidate }) {
  const q = qualifiedLeadScore(c);
  if (!q) return null;
  return (
    <p data-testid="qualified-lead-score" className="m-0 mt-2 text-[12.5px] leading-snug text-ink">
      <span className="font-semibold">Fit and reachability score: {q.score} / 100</span>
      <span className="text-ink-muted"> ({q.fit}% criteria matched × {q.reachable}% reachable)</span>
    </p>
  );
}

const qualificationCutoff = AUTOPILOT_LEAD_SCORE_CUTOFF.toLocaleString("en", { style: "percent" });

function qualificationPercent(score: number | null | undefined): string {
  if (score == null) return "Unavailable";
  const percent = score.toLocaleString("en", { style: "percent", maximumFractionDigits: 2 });
  if (percent !== qualificationCutoff || score === AUTOPILOT_LEAD_SCORE_CUTOFF) return percent;
  return `${score >= AUTOPILOT_LEAD_SCORE_CUTOFF ? ">" : "<"}${qualificationCutoff}`;
}

function WebsiteScoreComparison({ candidate }: { candidate: Candidate }) {
  const result = candidate.lya_evidence_comparison;
  if (!result) return null;
  return (
    <div data-testid="lya-gtm-score-comparison" className="mt-2 text-[12.5px] leading-snug text-ink">
      <p className="m-0 font-semibold">LYA-GTM-v1 score comparison</p>
      <dl className="mt-1 grid grid-cols-2 gap-1.5">
        <div className="rounded-lg bg-surface-sunken px-2 py-1.5">
          <dt className="text-ink-muted">Original</dt>
          <dd className="m-0 font-semibold">{qualificationPercent(candidate.lya_qualification_score)}</dd>
        </div>
        <div className="rounded-lg bg-surface-sunken px-2 py-1.5">
          <dt className="text-ink-muted">With website evidence</dt>
          <dd className="m-0 font-semibold">{qualificationPercent(result.score)}</dd>
        </div>
      </dl>
      <p className="m-0 text-ink-muted">
        {result.blocked ? "Skipped by workspace eligibility rules." : result.excerpts === 0 ? "No additional website excerpts available." : (
          <>{result.excerpts} {result.excerpts === 1 ? "excerpt" : "excerpts"} from {result.pages} {result.pages === 1 ? "page" : "pages"}.</>
        )} Autopilot uses the website-evidence score and the {qualificationCutoff} cutoff.
      </p>
    </div>
  );
}

function CountAndWhy({ c }: { c: Candidate }) {
  const why = removalReason(c);
  const score = c.lya_qualification_score;
  return (
    <>
      <p className="m-0 mt-2 text-[12.5px] font-semibold text-ink">{fitCountText(c)}</p>
      <QualifiedScore c={c} />
      {c.lya_evidence_comparison ? <WebsiteScoreComparison candidate={c} /> : (
        <p data-testid="lya-gtm-qualification-score" className="m-0 mt-2 text-[12.5px] leading-snug text-ink">
          {score == null ? (
            "No LYA-GTM-v1 qualification score yet."
          ) : (
            <>
              <span className="font-semibold">
                LYA-GTM-v1 qualified lead score: {qualificationPercent(score)}
              </span>
              <span className="text-ink-muted">
                {" "}(original model estimate)
              </span>
            </>
          )}
        </p>
      )}
      {!c.lya_evidence_comparison && score != null ? (
        <p className="m-0 text-[12.5px] text-ink-muted">Awaiting the website-evidence score for Autopilot.</p>
      ) : null}
      {why ? <p className="m-0 mt-1.5 text-[12.5px] leading-snug text-ink">{why}</p> : null}
    </>
  );
}

function Rank({ rank }: { rank: number }) {
  return (
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-brand">
      <span className="sr-only">Rank </span>
      {rank}
    </span>
  );
}

/** The button column: Remove or Bring back (admin, shortlist waiting), or what the gates decided (after the confirmation). */
function Action({ c, canEdit, pending, showOutcome, onToggle, block }: RowProps & { c: Candidate; block?: boolean }) {
  if (c.removed && showOutcome) return <Chip tone="neutral" description={REMOVED_CANDIDATE_SENTENCE}>Removed</Chip>;
  if (showOutcome) return <Chip tone={gateTone(c.gate_result)} wrap>{gateResultLabel(c.gate_result)}</Chip>;
  if (!canEdit) return null;
  return (
    <ActionButton variant="secondary" icon={c.removed ? RotateCcw : X} loading={pending} onClick={() => onToggle(c)} aria-label={`${c.removed ? "Bring back" : "Remove"} ${c.name}`} className={block ? "w-full" : undefined}>
      {c.removed ? "Bring back" : "Remove"}
    </ActionButton>
  );
}

/** One company as a table row (768 px and wider). */
export function CandidateRow(props: RowProps) {
  const c = props.candidate;
  const cell = "border-t border-line px-3.5 py-3 align-top";
  return (
    <tr className={cx(c.removed && REMOVED_BG)}>
      <td className={cell}>
        <Rank rank={c.rank} />
      </td>
      <td className={cell}>
        <div className="flex min-w-0 flex-col gap-2.5">
          <Name c={c} />
          {c.removed && !props.showOutcome ? <Chip tone="neutral" className="self-start" description={REMOVED_CANDIDATE_SENTENCE}>Removed</Chip> : null}
          <Quote c={c} />
        </div>
      </td>
      <td className={cell}>
        <FitList c={c} />
        <CountAndWhy c={c} />
      </td>
      {props.canEdit || props.showOutcome ? (
        <td className={cell}>
          <Action {...props} c={c} />
        </td>
      ) : null}
    </tr>
  );
}

/** One company as a card (below 768 px): everything visible, then the button across the card. */
export function CandidateCard(props: RowProps) {
  const c = props.candidate;
  const hasAction = props.canEdit || props.showOutcome;
  return (
    <li className={cx("flex min-w-0 flex-col gap-3 rounded-card bg-surface p-[18px] shadow-card", c.removed && REMOVED_BG)}>
      <div className="flex items-start gap-3">
        <Rank rank={c.rank} />
        <div className="min-w-0 flex-1">
          <Name c={c} />
          {c.removed && !props.showOutcome ? <Chip tone="neutral" className="mt-2" description={REMOVED_CANDIDATE_SENTENCE}>Removed</Chip> : null}
        </div>
      </div>
      <Quote c={c} />
      <div>
        <FitChips c={c} />
        <CountAndWhy c={c} />
      </div>
      {hasAction ? (
        <div className="flex">
          <Action {...props} c={c} block />
        </div>
      ) : null}
    </li>
  );
}

/**
 * The list in both layouts. The last column of the table is the button (header read out as "Actions"), or "What happened" after the confirmation. With
 * nothing to show in it (view only, stale shortlist) the column is left out.
 */
export function CandidateList({
  label,
  candidates,
  canEdit,
  pendingIds,
  showOutcome,
  onToggle,
}: {
  label: string;
  candidates: readonly Candidate[];
  canEdit: boolean;
  pendingIds: ReadonlySet<string>;
  showOutcome: boolean;
  onToggle: (c: Candidate) => void;
}) {
  if (candidates.length === 0) return null;
  const hasAction = canEdit || showOutcome;
  return (
    <>
      <div role="region" aria-label={label} tabIndex={0} className="relative hidden overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] md:block">
        <table className="w-full table-fixed border-collapse text-[13.5px]">
          <caption className="sr-only">{label}</caption>
          <colgroup>
            <col className="w-[60px]" />
            <col className="w-[40%]" />
            <col />
            {hasAction ? <col className={showOutcome ? "w-[220px]" : "w-[162px]"} /> : null}
          </colgroup>
          <thead>
            <tr className="bg-surface-sunken text-left text-xs font-semibold text-ink-muted">
              <th scope="col" className="px-3.5 py-3 font-semibold">Rank</th>
              <th scope="col" className="px-3.5 py-3 font-semibold">Company, quote and source</th>
              <th scope="col" className="px-3.5 py-3 font-semibold">How it matches your criteria</th>
              {hasAction ? (
                <th scope="col" className="px-3.5 py-3 font-semibold">
                  {showOutcome ? "What happened" : <span className="sr-only">Actions</span>}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <CandidateRow key={c.id} candidate={c} canEdit={canEdit} pending={pendingIds.has(c.id)} showOutcome={showOutcome} onToggle={onToggle} />
            ))}
          </tbody>
        </table>
      </div>
      <ol aria-label={label} className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
        {candidates.map((c) => (
          <CandidateCard key={c.id} candidate={c} canEdit={canEdit} pending={pendingIds.has(c.id)} showOutcome={showOutcome} onToggle={onToggle} />
        ))}
      </ol>
    </>
  );
}
