import { ExternalLink, FileUp, Landmark, ShieldCheck, Sparkles, TriangleAlert, History, type LucideIcon } from "lucide-react";
import type { ProvenanceLabel } from "@/lib/contracts/status";
import type { BadgeTone } from "./Badge";
import { Chip } from "./Chip";

interface ProvenanceInfo {
  label: string;
  description: string;
  tone: BadgeTone;
  icon: LucideIcon;
}

/** Provenance labels (PRD 13.3). Wording follows the PRD table: a reader must tell what we know from what the AI guesses. */
export const PROVENANCE_INFO: Record<ProvenanceLabel, ProvenanceInfo> = {
  USER_SUPPLIED: {
    label: "From your file",
    description: "Came from your CSV or form. We have not independently checked it.",
    tone: "neutral",
    icon: FileUp,
  },
  VERIFIED_SOURCE: {
    label: "Verified",
    description: "Found on a permitted public page. We stored the page address, retrieval time and the supporting snippet.",
    tone: "success",
    icon: ShieldCheck,
  },
  REGISTRY: {
    label: "Registry",
    description: "Confirmed by an official company registry.",
    tone: "success",
    icon: Landmark,
  },
  AI_HYPOTHESIS: {
    label: "AI guess, not verified",
    description: "An inference the AI made, not a fact. It never counts as evidence and never decides a score.",
    tone: "neutral",
    icon: Sparkles,
  },
  CONFLICTING: {
    label: "Conflicting",
    description: "Two sources disagree. A person needs to resolve it.",
    tone: "warning",
    icon: TriangleAlert,
  },
  STALE: {
    label: "Stale",
    description: "Older than the freshness limit set in your ICP, so it does not count as current evidence.",
    tone: "warning",
    icon: History,
  },
};

export function safeHttpUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Provenance badge: icon + text + tooltip + screen-reader explanation. A verified fact can carry a source link
 * (PRD 13.3: "Green badge + source link"); only http(s) addresses are linked.
 */
export function ProvenanceBadge({ label, sourceUrl, className }: { label: ProvenanceLabel; sourceUrl?: string; className?: string }) {
  const info = PROVENANCE_INFO[label];
  const href = safeHttpUrl(sourceUrl);
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className ?? ""}`}>
      <Chip tone={info.tone} icon={info.icon} label={info.label} description={info.description} />
      {href && (label === "VERIFIED_SOURCE" || label === "REGISTRY") ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium">
          View source<span className="sr-only"> (opens in a new tab)</span>
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      ) : null}
    </span>
  );
}
