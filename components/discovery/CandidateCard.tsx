import { Check, ExternalLink, Minus, RotateCcw, X } from "lucide-react";
import type { Candidate } from "@/lib/contracts/discovery";
import { cx } from "@/lib/ui/cx";
import { fitChips, fitCountText, isStrongMatch, removalReason, gateResultLabel, safeHttpUrl, sourceHost } from "@/lib/ui/discovery";
import { Button } from "@/components/ui/Button";

/**
 * One company on the shortlist: rank, name, domain, country, the quote that shows the match with a link to the page it came from, and the fit
 * the server counted. Name, domain and quote come from a search result and are untrusted: React renders them as text, never as HTML, and the
 * source link is only made when the URL is a plain http(s) URL.
 */
export function CandidateCard({
  candidate: c,
  canEdit,
  pending,
  showOutcome,
  onToggle,
}: {
  candidate: Candidate;
  /** Remove and bring back are only offered while the shortlist waits (admin, not stale, not confirmed). */
  canEdit: boolean;
  pending: boolean;
  /** After the confirmation: show what the gates decided instead of the remove button. */
  showOutcome: boolean;
  onToggle: (c: Candidate) => void;
}) {
  const href = safeHttpUrl(c.source_url);
  const host = sourceHost(c.source_url);
  return (
    <li className={cx("rounded-card border border-line bg-card p-4 transition-shadow hover:shadow-lift sm:p-5", c.removed && "bg-line/30")}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span
          aria-label={`Rank ${c.rank}`}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lime-soft text-sm font-semibold text-primary"
        >
          {c.rank}
        </span>
        <div className="min-w-0 flex-1 basis-60 space-y-2">
          <div>
            <h3 className={cx("text-base font-semibold break-words", c.removed && "text-muted-aa line-through")}>{c.name}</h3>
            <p className="text-sm break-all text-muted-aa">
              {c.domain}
              <span aria-hidden> · </span>
              <span className="sr-only">, </span>
              {c.country ?? "Country not shown"}
            </p>
          </div>
          <figure className="space-y-1.5 rounded-xl bg-background p-3">
            <blockquote className="text-sm break-words text-ink">&ldquo;{c.quote}&rdquo;</blockquote>
            <figcaption className="text-xs text-muted-aa">
              {href && host ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 break-all">
                  Source: {host}
                  <ExternalLink aria-hidden className="size-3.5 shrink-0" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span>Source link not shown because the address is not a normal web address.</span>
              )}
            </figcaption>
          </figure>
          <div className="space-y-1">
            <ul aria-label={`Why ${c.name} matches`} className="flex flex-wrap gap-2">
              {fitChips(c).map((chip) => (
                <li
                  key={chip.key}
                  title={`Looked for: ${chip.value}`}
                  className={cx(
                    "inline-flex flex-wrap items-center gap-x-1 rounded-2xl border px-2.5 py-1 text-xs font-medium",
                    chip.matched ? "border-primary/20 bg-lime-soft text-primary" : "border-line bg-transparent text-muted-aa",
                  )}
                >
                  {chip.matched ? <Check aria-hidden className="size-3.5" /> : <Minus aria-hidden className="size-3.5" />}
                  {chip.label}
                  {chip.seen ? <span className="font-normal text-muted-aa">({chip.seen})</span> : null}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-aa">
              {fitCountText(c)}
              {isStrongMatch(c) ? null : <span className="ml-2 rounded-full border border-line px-2 py-0.5 font-medium text-ink">Partial match</span>}
            </p>
            {removalReason(c) ? <p className="text-xs font-medium text-ink">{removalReason(c)}</p> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          {c.removed ? <span className="rounded-full border border-muted/50 bg-line px-2.5 py-1 text-xs font-medium text-ink">Removed</span> : null}
          {showOutcome && !c.removed ? (
            <span className="rounded-full border border-secondary/30 bg-secondary/10 px-2.5 py-1 text-xs font-medium text-secondary">{gateResultLabel(c.gate_result)}</span>
          ) : null}
          {canEdit ? (
            <Button variant="secondary" loading={pending} onClick={() => onToggle(c)} aria-label={`${c.removed ? "Bring back" : "Remove"} ${c.name}`}>
              {c.removed ? <RotateCcw aria-hidden className="size-4" /> : <X aria-hidden className="size-4" />}
              {c.removed ? "Bring back" : "Remove"}
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
