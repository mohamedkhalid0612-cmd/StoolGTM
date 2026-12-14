import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  Copy,
  FileCheck,
  History,
  FileText,
  Hourglass,
  Inbox,
  LoaderCircle,
  Lock,
  Pause,
  RefreshCw,
  Send,
  ShieldOff,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { BadgeTone } from "./Badge";
import { Chip } from "./Chip";

interface StatusInfo {
  label: string;
  /** Plain-English meaning (PRD 6.3 status tables and 6.7 content guidelines). */
  description: string;
  tone: BadgeTone;
  icon: LucideIcon;
}

/** Company status values and draft states (PRD 6.3). Keys match lib/contracts/status.ts. */
export const STATUS_INFO = {
  // Company statuses
  IMPORTED: { label: "Imported", description: "Passed import checks. Research can start.", tone: "neutral", icon: Inbox },
  QUEUED: { label: "Queued", description: "Waiting for a worker to start the research run.", tone: "neutral", icon: Clock },
  RESEARCHING: { label: "Researching", description: "Research is running now. You can leave this page.", tone: "info", icon: LoaderCircle },
  RESEARCHED: { label: "Researched", description: "Pages on the company's own website were read. The facts we found and the score are on the company page.", tone: "success", icon: CircleCheck },
  NO_EVIDENCE: { label: "No evidence", description: "We found fewer than two facts we can cite.", tone: "warning", icon: CircleHelp },
  RESTRICTED: {
    label: "Restricted",
    description: "This site blocks automated reading or asks crawlers not to read these pages. We didn't try to get around it.",
    tone: "warning",
    icon: Lock,
  },
  UNREACHABLE: { label: "Unreachable", description: "This domain doesn't exist or is offline. Check the domain.", tone: "danger", icon: CircleX },
  NEEDS_RESOLUTION: {
    label: "Needs resolution",
    description: "Something needs a person: sources disagree, the name doesn't match, or the draft failed our checks.",
    tone: "warning",
    icon: TriangleAlert,
  },
  ON_HOLD: { label: "On hold", description: "On hold. A reviewer or admin can release it. Nothing runs until it is released.", tone: "warning", icon: Pause },
  SUPPRESSED: {
    label: "Suppressed",
    description: "On your do-not-contact list. We won't research this company.",
    tone: "danger",
    icon: ShieldOff,
  },
  BLOCKED_EXISTING_CLIENT: { label: "Existing client", description: "On your existing-client list. We won't research this company.", tone: "danger", icon: Ban },
  DUPLICATE: { label: "Duplicate", description: "This company already exists. It is linked to the original.", tone: "neutral", icon: Copy },
  CANCELLED: { label: "Cancelled", description: "The run was cancelled by a person. It can be run again.", tone: "neutral", icon: CircleX },
  FAILED: { label: "Failed", description: "A system error stopped the run. It can be run again.", tone: "danger", icon: CircleAlert },
  CAP_REACHED: { label: "Cap reached", description: "You've reached this month's limit. Work already running will finish.", tone: "warning", icon: Hourglass },
  // Draft states
  GENERATING: { label: "Generating", description: "The AI is writing the draft.", tone: "info", icon: LoaderCircle },
  VALIDATING: { label: "Validating", description: "The checker is testing every claim in the draft against its sources.", tone: "info", icon: LoaderCircle },
  REGENERATING: { label: "Regenerating", description: "The draft failed a check, so it is being rewritten once.", tone: "info", icon: RefreshCw },
  DRAFT_READY: { label: "Ready for review", description: "The draft passed our checks and is waiting in the approval queue.", tone: "info", icon: FileText },
  // EDITED is stored on the OLD version when a newer one replaces it: after an edit (M5) or after Write again (since 2026-12-10). It never changes again.
  EDITED: { label: "Replaced", description: "A newer version replaced this one, after an edit or Write again. It stays here as history.", tone: "neutral", icon: History },
  APPROVED: { label: "Approved", description: "A reviewer approved this exact version.", tone: "success", icon: FileCheck },
  REJECTED: { label: "Rejected", description: "A reviewer rejected this version.", tone: "danger", icon: CircleX },
  REVOKED: { label: "Approval revoked", description: "Approval was withdrawn before export. The draft is back in review.", tone: "warning", icon: RefreshCw },
  VOIDED: { label: "Voided", description: "The company became suppressed before export, so this draft can't be used.", tone: "danger", icon: Ban },
  EXPORTED: { label: "Exported", description: "Copied or exported for sending outside the product.", tone: "success", icon: Copy },
  SENT: { label: "Sent", description: "Sent by the product.", tone: "success", icon: Send },
} as const satisfies Record<string, StatusInfo>;

export type StatusKey = keyof typeof STATUS_INFO;

/** Company status or draft state badge: icon + text + tooltip + screen-reader explanation (PRD 6.6, NFR-A11Y-3). */
export function StatusBadge({ status, className }: { status: StatusKey; className?: string }) {
  const info: StatusInfo = STATUS_INFO[status];
  return <Chip tone={info.tone} icon={info.icon} label={info.label} description={info.description} className={className} />;
}
