"use client";

import { ExternalLink } from "lucide-react";
import {
  sentenceDomId,
  shortDate,
  sourceDomId,
  sourceHost,
  type ActiveLink,
  type EvidenceCardModel,
  type EvidenceGroups,
} from "@/lib/ui/approvals";
import { cx } from "@/lib/ui/cx";
import { Chip } from "@/components/ui/Chip";
import { PROVENANCE_INFO } from "@/components/ui/ProvenanceBadge";
import { focusById } from "./Message";

/**
 * One cited fact beside the message (PRD FR-APR-3): the source link, the date, the quote and what kind of fact it is. These are the facts the draft was
 * checked against when it was written (a snapshot), so they stay as they were even when the company is researched again. The quote comes from a website, so
 * it is untrusted: it is shown as plain text in a quotation, never as HTML and never followed.
 */
function EvidenceCard({ card, lit, onActive }: { card: EvidenceCardModel; lit: boolean; onActive: (a: ActiveLink) => void }) {
  const ev = card.evidence;
  const info = PROVENANCE_INFO[ev.label];
  const host = sourceHost(ev.source_url);
  const date = shortDate(ev.retrieved_at);
  return (
    <article
      id={sourceDomId(ev.fact_id)}
      tabIndex={0}
      aria-label={`Source ${card.number}: ${ev.claim}`}
      onMouseEnter={() => onActive({ kind: "source", key: ev.fact_id })}
      onMouseLeave={() => onActive(null)}
      onFocus={() => onActive({ kind: "source", key: ev.fact_id })}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onActive(null);
      }}
      className={cx(
        "flex min-w-0 flex-col gap-2 rounded-2xl bg-surface px-4 py-3.5 transition-colors outline-none",
        "shadow-[inset_0_0_0_1px_var(--p-line)] focus-visible:shadow-[inset_0_0_0_2px_var(--p-focus)]",
        lit && "bg-accent-soft shadow-[inset_0_0_0_2px_var(--p-brand)]",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <b className="text-[13px] font-semibold text-ink">Source {card.number}</b>
        <Chip tone={info.tone} icon={info.icon} label={info.label} description={info.description} />
      </div>
      <p className="m-0 text-sm leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{ev.claim}</p>
      {ev.snippet ? (
        <blockquote className="m-0 rounded-xl bg-surface-sunken px-3 py-2 text-[13.5px] leading-[1.5] text-ink [overflow-wrap:anywhere]">
          <q className="[quotes:'“'_'”']">{ev.snippet}</q>
        </blockquote>
      ) : (
        <p className="m-0 text-[13px] text-ink-muted">No quote was stored for this fact.</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ink-muted">
        {host && ev.source_url ? (
          <a href={ev.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
            Open the page on {host}
            <span className="sr-only"> (opens in a new tab)</span>
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        ) : (
          <span>No page address was stored.</span>
        )}
        <span>{date ? `Retrieved ${date}` : "Date not stored"}</span>
      </div>
      <p className="m-0 flex flex-wrap items-center gap-x-1.5 text-[13px] text-ink-muted">
        Used in
        {card.usedIn.map((n) => (
          <a
            key={n}
            href={`#${sentenceDomId(n)}`}
            onClick={(e) => {
              e.preventDefault();
              focusById(sentenceDomId(n));
            }}
            className="inline-flex min-h-11 min-w-6 items-center font-semibold text-link underline underline-offset-[3px]"
          >
            sentence {n}
          </a>
        ))}
      </p>
    </article>
  );
}

/**
 * The right-hand column: one card per cited fact, then a plain note for the sentences that need no company fact. A statement about the company with no source
 * is called out here too, so nothing is hidden.
 */
export function EvidenceColumn({ groups, litSources, onActive }: { groups: EvidenceGroups; litSources: ReadonlySet<string>; onActive: (a: ActiveLink) => void }) {
  const unsourced = groups.noSource.filter((s) => s.type === "statement");
  const free = groups.noSource.filter((s) => s.type !== "statement");
  return (
    <div className="flex flex-col gap-2.5">
      {groups.cards.length === 0 ? (
        <p className="m-0 rounded-2xl bg-surface-sunken px-4 py-3 text-sm text-ink-muted">This draft cites no facts.</p>
      ) : (
        groups.cards.map((c) => <EvidenceCard key={c.key} card={c} lit={litSources.has(c.key)} onActive={onActive} />)
      )}
      {unsourced.length > 0 ? (
        <p role="alert" className="m-0 rounded-2xl bg-danger-soft px-4 py-3 text-[13.5px] leading-snug text-danger">
          {unsourced.length === 1 ? `Sentence ${unsourced[0].sentence} says` : `Sentences ${unsourced.map((s) => s.sentence).join(", ")} say`} something about the company without a source. Do not approve it as it is.
        </p>
      ) : null}
      {free.length > 0 ? (
        <p className="m-0 rounded-2xl bg-surface-sunken px-4 py-3 text-[13.5px] leading-snug text-ink-muted">
          {free.map((s) => `Sentence ${s.sentence} is ${s.type === "question" ? "a question" : "about your own offer"}`).join(". ")}. These need no company fact.
        </p>
      ) : null}
    </div>
  );
}
