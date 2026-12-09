import { Ban, CircleAlert, CircleCheck, CircleDashed, CircleX, Clock, LoaderCircle, Lock, TriangleAlert, type LucideIcon } from "lucide-react";
import type { CompanyStatus } from "@/lib/contracts/status";
import type { BadgeTone } from "@/components/ui/Badge";
import { Chip } from "@/components/ui/Chip";

interface ResearchInfo {
  label: string;
  description: string;
  tone: BadgeTone;
  icon: LucideIcon;
}

const NOT_RESEARCHED: ResearchInfo = { label: "Not researched", description: "This company is stopped by a check, so it is never researched.", tone: "neutral", icon: Ban };

/** Research view of a company status for the companies list: the words say what happened to the research, with an icon (never colour alone). */
export const RESEARCH_INFO: Record<CompanyStatus, ResearchInfo> = {
  IMPORTED: { label: "Not started", description: "Research has not been started for this company yet.", tone: "neutral", icon: CircleDashed },
  QUEUED: { label: "Waiting to start", description: "A research run is queued and will start on its own.", tone: "neutral", icon: Clock },
  RESEARCHING: { label: "Reading website", description: "Research is running now. You can leave this page.", tone: "info", icon: LoaderCircle },
  RESEARCHED: { label: "Researched", description: "Pages on the company's own website were read. The facts we found and the score are on the company page.", tone: "success", icon: CircleCheck },
  NO_EVIDENCE: { label: "Nothing to cite", description: "Pages were read but fewer than two facts could be cited.", tone: "warning", icon: TriangleAlert },
  RESTRICTED: { label: "Site blocks reading", description: "The website blocks automated reading or its robots.txt asks us to stay out. We did not try to get around it.", tone: "warning", icon: Lock },
  UNREACHABLE: { label: "Site not reachable", description: "The domain does not exist or the site is offline.", tone: "danger", icon: CircleX },
  NEEDS_RESOLUTION: { label: "Needs a person", description: "Something needs a person to look at it.", tone: "warning", icon: TriangleAlert },
  CANCELLED: { label: "Cancelled", description: "Research was cancelled. Pages already read were kept. It can be run again.", tone: "neutral", icon: CircleX },
  FAILED: { label: "Run failed", description: "The research run failed. Nothing from it is used. It can be tried again.", tone: "danger", icon: CircleAlert },
  CAP_REACHED: { label: "Monthly limit reached", description: "This month's research limit was reached, so research did not start.", tone: "warning", icon: Clock },
  ON_HOLD: NOT_RESEARCHED,
  SUPPRESSED: NOT_RESEARCHED,
  BLOCKED_EXISTING_CLIENT: NOT_RESEARCHED,
  DUPLICATE: NOT_RESEARCHED,
};

export function ResearchBadge({ status, className }: { status: CompanyStatus; className?: string }) {
  const info = RESEARCH_INFO[status];
  return <Chip tone={info.tone} icon={info.icon} label={info.label} description={info.description} className={className} />;
}
