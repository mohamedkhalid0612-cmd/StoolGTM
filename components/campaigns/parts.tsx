import Link from "next/link";
import { Archive, CircleDot, Mail, MessageSquare, type LucideIcon } from "lucide-react";
import type { CampaignChannel } from "@/lib/contracts/campaign";
import type { CampaignRef, CampaignStatus } from "@/lib/contracts/outreach";
import { campaignHref, CAMPAIGN_STATUS_WORDS, channelWordsFor } from "@/lib/ui/campaign";
import { Chip } from "@/components/ui/Chip";

/**
 * The small pieces the campaign screens share (CR-015 phase C): the Campaigns list and detail pages, the Outreach page, the company page and the approval
 * view all use the same words and icons. Meaning is never colour alone: every chip has an icon and words.
 */

/** The link that opens a campaign. The 44 px strip around the words makes the touch target tall enough without changing the look. */
export const CAMPAIGN_NAME_LINK =
  "relative font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere] after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

const STATUS_ICON: Record<CampaignStatus, LucideIcon> = { ACTIVE: CircleDot, ARCHIVED: Archive };

/** Active or Archived, as a chip with its explanation. */
export function CampaignStatusChip({ status }: { status: CampaignStatus }) {
  const info = CAMPAIGN_STATUS_WORDS[status];
  return <Chip tone={status === "ACTIVE" ? "success" : "neutral"} icon={STATUS_ICON[status]} label={info.label} description={info.description} />;
}

/** "Email", "LinkedIn" or "Email and LinkedIn" with small icons (the words carry the meaning). */
export function CampaignChannelWords({ channel }: { channel: CampaignChannel }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {channel !== "linkedin" ? <Mail aria-hidden className="size-4 shrink-0 text-ink-muted" /> : null}
      {channel !== "email" ? <MessageSquare aria-hidden className="size-4 shrink-0 text-ink-muted" /> : null}
      {channelWordsFor(channel)}
    </span>
  );
}

/** "Campaign: Spring logistics push" as a link to the campaign. Used next to a sent message and on the company page. */
export function CampaignLine({ campaign, className }: { campaign: CampaignRef; className?: string }) {
  return (
    <span className={className}>
      Campaign:{" "}
      <Link href={campaignHref(campaign.id)} className="font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
        {campaign.name}
      </Link>
      {campaign.status === "ARCHIVED" ? <span className="text-ink-muted"> (archived)</span> : null}
    </span>
  );
}
