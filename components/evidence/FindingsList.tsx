import { Ban, ExternalLink, ShieldAlert } from "lucide-react";
import type { FindingView } from "@/lib/contracts/evidence";
import { findingAnchor, formatDate, notCitableNote, orderFindings } from "@/lib/ui/evidence";
import { cx } from "@/lib/ui/cx";
import { Banner } from "@/components/companies/Banner";
import { Chip } from "@/components/ui/Chip";
import { ProvenanceBadge, safeHttpUrl } from "@/components/ui/ProvenanceBadge";

/** Shown when `injection_flagged` is true (FR-RES-7, AC22). The text is never shown or followed. */
export function InjectionBanner() {
  return (
    <Banner tone="warn" title="Some text on this site looked like instructions and was ignored">
      We treat everything on a website as information only. Nothing on the site can change what we do, so the facts below are still safe to read. You may want to check the site yourself.
    </Banner>
  );
}

function SourceLink({ url }: { url: string | undefined }) {
  const href = safeHttpUrl(url);
  if (!href) return null;
  const host = new URL(href).host;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-[5px] text-[13px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
      <span>
        View source on {host}
        <span className="sr-only"> (opens in a new tab)</span>
        <ExternalLink aria-hidden className="ml-1 inline size-3.5 align-[-2px]" />
      </span>
    </a>
  );
}

/** One finding: claim, label, quote, source link and dates. A fact that cannot be cited says why, in words. */
export function FindingItem({ finding }: { finding: FindingView }) {
  const note = notCitableNote(finding);
  const isGuess = finding.label === "AI_HYPOTHESIS";
  return (
    <li id={findingAnchor(finding.id)} className={cx("flex min-w-0 scroll-mt-24 flex-col gap-2 rounded-2xl px-4 py-3.5", finding.citable ? "shadow-[inset_0_0_0_1px_var(--p-line)]" : "bg-surface-sunken")}>
      <div className="flex flex-col gap-2">
        <b className="text-[14.5px] leading-snug font-semibold text-pretty">{finding.claim}</b>
        <span className="flex min-h-11 flex-wrap items-center gap-x-1.5">
          <ProvenanceBadge label={finding.label} />
          {finding.resolution === "CHOSEN" ? <Chip tone="success" icon={ShieldAlert} label="Chosen by a reviewer" description="A reviewer decided this is the right fact." /> : null}
          {!finding.citable ? <Chip tone="neutral" icon={Ban} label="Not citable" description="This fact cannot be cited." /> : null}
        </span>
      </div>
      {note ? <p className="m-0 text-[13px] leading-normal text-ink-muted">{note}</p> : null}
      {finding.snippet && !isGuess ? (
        <blockquote className="m-0 border-l-2 border-line-strong py-0 pr-0 pl-3 text-[13.5px] leading-normal text-pretty text-ink">
          <span className="sr-only">Quote from the page: </span>
          “{finding.snippet}”
        </blockquote>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 text-[12.5px] text-ink-muted">
        <SourceLink url={finding.source_url} />
        {finding.published_on ? <span>Published {formatDate(finding.published_on)}</span> : null}
        {finding.retrieved_at ? <span>Read on {formatDate(finding.retrieved_at)}</span> : null}
        {isGuess ? <span>No source page: the AI inferred this</span> : null}
      </div>
    </li>
  );
}

/** The findings of the latest finished run. Facts we can cite come first; the rest stay visible and are marked not citable. */
export function FindingsList({ findings }: { findings: FindingView[] }) {
  const ordered = orderFindings(findings);
  const citable = findings.filter((f) => f.citable).length;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted" aria-live="polite">
        {findings.length} {findings.length === 1 ? "finding" : "findings"}, {citable} we can cite. Facts we cannot cite stay listed so you can see why.
      </p>
      <ul aria-label="Findings" className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 md:grid-cols-2">
        {ordered.map((f) => (
          <FindingItem key={f.id} finding={f} />
        ))}
      </ul>
    </div>
  );
}
