import { Ban, ExternalLink, ShieldAlert } from "lucide-react";
import type { FindingView } from "@/lib/contracts/evidence";
import { findingAnchor, formatDate, notCitableNote, orderFindings } from "@/lib/ui/evidence";
import { Badge } from "@/components/ui/Badge";
import { ProvenanceBadge, safeHttpUrl } from "@/components/ui/ProvenanceBadge";
import { Alert } from "@/components/ui/States";

/** Shown when `injection_flagged` is true (FR-RES-7, AC22). The text is never shown or followed. */
export function InjectionBanner() {
  return (
    <Alert tone="warning" title="Some text on this site looked like instructions and was ignored">
      <span className="flex items-start gap-2">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>We treat everything on a website as information only. Nothing on the site can change what we do, so the facts below are still safe to read. You may want to check the site yourself.</span>
      </span>
    </Alert>
  );
}

function SourceLink({ url }: { url: string | undefined }) {
  const href = safeHttpUrl(url);
  if (!href) return null;
  const host = new URL(href).host;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 text-sm font-medium break-all">
      View source on {host}
      <span className="sr-only"> (opens in a new tab)</span>
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
    </a>
  );
}

/** One finding: claim, label, quote, source link and dates. A fact that cannot be cited says why, in words. */
export function FindingItem({ finding }: { finding: FindingView }) {
  const note = notCitableNote(finding);
  const isGuess = finding.label === "AI_HYPOTHESIS";
  return (
    <li id={findingAnchor(finding.id)} className={`scroll-mt-24 space-y-2 rounded-control border p-4 ${finding.citable ? "border-line" : "border-line bg-card"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium text-ink">{finding.claim}</p>
        <div className="flex flex-wrap items-center gap-2">
          <ProvenanceBadge label={finding.label} />
          {finding.resolution === "CHOSEN" ? <Badge tone="success" icon={ShieldAlert} label="Chosen by a reviewer" description="A reviewer decided this is the right fact." /> : null}
          {!finding.citable ? <Badge tone="neutral" icon={Ban} label="Not citable" description="A draft may not cite this fact." /> : null}
        </div>
      </div>
      {note ? <p className="text-sm text-muted-aa">{note}</p> : null}
      {finding.snippet && !isGuess ? (
        <blockquote className="border-l-2 border-line pl-3 text-sm text-ink">
          <span className="sr-only">Quote from the page: </span>
          “{finding.snippet}”
        </blockquote>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-aa">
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
    <div className="space-y-3">
      <p className="text-sm text-muted-aa" aria-live="polite">
        {findings.length} {findings.length === 1 ? "finding" : "findings"}, {citable} we can cite. Facts we cannot cite stay listed so you can see why.
      </p>
      <ul aria-label="Findings" className="space-y-3">
        {ordered.map((f) => (
          <FindingItem key={f.id} finding={f} />
        ))}
      </ul>
    </div>
  );
}
