"use client";

import { ArrowUpRight } from "lucide-react";
import type { DraftSegmentView, DraftValidation } from "@/lib/contracts/draft";
import {
  failuresForSentence,
  SEGMENT_TYPE_LABEL,
  sentenceDomId,
  sourceDomId,
  type ActiveLink,
  type EvidenceGroups,
} from "@/lib/ui/approvals";
import { cx } from "@/lib/ui/cx";

/** Moves keyboard focus to a card or a sentence and scrolls it into view (the jump links between a sentence and its source). */
export function focusById(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/**
 * The message, one numbered sentence per row (PRD §6.5 "Approval view"). Every sentence is a focusable group: pointing at it or focusing it lights up
 * its source cards on the right (`active`), and its "Source" links jump to them. Questions and sentences about you say that no company fact is needed.
 * A sentence that failed our checks is marked with the reason (never the draft text). All text is rendered as text, never as HTML.
 */
export function Message({
  segments,
  validation,
  groups,
  litSentences,
  onActive,
}: {
  segments: readonly DraftSegmentView[];
  validation: DraftValidation | null;
  groups: EvidenceGroups;
  litSentences: ReadonlySet<number>;
  onActive: (a: ActiveLink) => void;
}) {
  const numberOf = (factId: string) => groups.cards.find((c) => c.key === factId)?.number ?? 0;
  return (
    <ol aria-label="Message, sentence by sentence" className="m-0 flex list-none flex-col gap-2 p-0">
      {segments.map((seg, i) => {
        const n = i + 1;
        const failures = failuresForSentence(validation, i);
        const lit = litSentences.has(n);
        const noSourceNeeded = seg.type !== "statement";
        return (
          <li
            key={n}
            id={sentenceDomId(n)}
            tabIndex={0}
            aria-describedby={seg.evidence.length > 0 ? seg.evidence.map((e) => sourceDomId(e.fact_id)).join(" ") : undefined}
            onMouseEnter={() => onActive({ kind: "sentence", number: n })}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive({ kind: "sentence", number: n })}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onActive(null);
            }}
            className={cx(
              "flex gap-3 rounded-2xl px-3.5 py-3 transition-colors outline-none",
              "shadow-[inset_0_0_0_1px_var(--p-line)] focus-visible:shadow-[inset_0_0_0_2px_var(--p-focus)]",
              lit && "bg-accent-soft shadow-[inset_0_0_0_2px_var(--p-brand)]",
            )}
          >
            <span aria-hidden className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xs font-bold text-ink">
              {n}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <p className="m-0 text-[15px] leading-[1.55] text-ink [overflow-wrap:anywhere]">
                <span className="sr-only">Sentence {n}. </span>
                {seg.text}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-muted">
                <span className="font-semibold">{SEGMENT_TYPE_LABEL[seg.type]}</span>
                {seg.evidence.length > 0 ? (
                  seg.evidence.map((ev) => (
                    <a
                      key={ev.fact_id}
                      href={`#${sourceDomId(ev.fact_id)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        focusById(sourceDomId(ev.fact_id));
                      }}
                      className="inline-flex min-h-11 items-center gap-0.5 font-semibold text-link underline underline-offset-[3px]"
                    >
                      Source {numberOf(ev.fact_id)}
                      <span className="sr-only">: {ev.claim}. Go to its evidence card.</span>
                      <ArrowUpRight aria-hidden className="size-3.5" />
                    </a>
                  ))
                ) : noSourceNeeded ? (
                  <span>{seg.type === "question" ? "A question: no company fact needed." : "About your own offer: no company fact needed."}</span>
                ) : (
                  <span className="font-semibold text-danger">No source: a statement about the company must cite one.</span>
                )}
              </div>
              {failures.length > 0 ? (
                <ul className="m-0 mt-0.5 flex list-none flex-col gap-1 p-0">
                  {failures.map((f) => (
                    <li key={f.message} className="rounded-xl bg-danger-soft px-2.5 py-1.5 text-[13px] leading-snug text-danger">
                      <b className="font-semibold">Failed our checks:</b> {f.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
