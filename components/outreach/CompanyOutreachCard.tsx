"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { CampaignRef, OutreachMessageView } from "@/lib/contracts/outreach";
import { outreachApi } from "@/lib/ui/api-cr015";
import { longDay } from "@/lib/ui/date-range";
import { followUpText } from "@/lib/ui/outreach";
import { CampaignLine } from "@/components/campaigns/parts";
import { SkeletonBlock } from "@/components/icp/parts";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { followUpBlockModel, isFollowUp } from "@/lib/ui/followup";
import { FollowUpDraftBlock } from "./FollowUpDraftBlock";
import { ChannelWords, DueChip, FollowUpTag, NoteChip, OutcomeChip } from "./parts";

/** One sent message as a read-only summary: when and where, the outcome, the follow-up date and any note, with a link to the draft that was sent. */
export function CompanyOutreachItem({ message, onSaved }: { message: OutreachMessageView; onSaved?: (m: OutreachMessageView) => void }) {
  const followUp = followUpText(message);
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <b className="font-semibold">
          <ChannelWords channel={message.channel} />
        </b>
        {isFollowUp(message) ? <FollowUpTag /> : null}
        <span className="text-ink-muted">
          Sent <time dateTime={message.sent_on}>{longDay(message.sent_on)}</time>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <OutcomeChip outcome={message.outcome} source={message.outcome_source} />
        {message.follow_up_due ? <DueChip /> : null}
        {message.company_note ? <NoteChip note={message.company_note} /> : null}
      </div>
      {message.campaign ? <CampaignLine campaign={message.campaign} className="text-[13px] leading-snug text-ink-muted" /> : null}
      {followUp ? (
        <p className="m-0 text-[13px] leading-snug text-ink-muted">
          Follow-up date: <time dateTime={message.follow_up_on ?? undefined}>{followUp}</time>
        </p>
      ) : null}
      {/* CR-015 phase D, kept small: where the follow-up of a first message stands. The button shows only when the server says this person may write one. */}
      {!isFollowUp(message) && followUpBlockModel(message) ? <FollowUpDraftBlock message={message} onSaved={onSaved ?? (() => {})} /> : null}
      <Link href={`/approvals/${encodeURIComponent(message.draft_id)}`} className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-link underline underline-offset-[3px]">
        {isFollowUp(message) ? "View the follow-up that was sent" : "View the draft that was sent"}
      </Link>
    </li>
  );
}

/**
 * The read-only line of the company page that names the ACTIVE campaign the company is in (CR-015 phase C), or says quietly that it is in none. The campaign is
 * changed on the Campaigns pages and from the Companies list, never here.
 */
export function CompanyCampaignLine({ campaign }: { campaign: CampaignRef | null }) {
  return campaign ? (
    <p className="m-0 text-sm leading-[1.55] text-ink">
      <CampaignLine campaign={campaign} />
    </p>
  ) : (
    <p className="m-0 text-sm leading-[1.55] text-ink-muted">Not in a campaign</p>
  );
}

/**
 * The Outreach card of the company page (CR-015 phase A): the company's sent messages, newest first, as a read-only summary with the same labels as the
 * Outreach page. Outcomes are recorded on the draft's page or on the Outreach page, not here. It has its own loading, empty and error states, so a failed
 * read never blanks the rest of the page.
 */
export function CompanyOutreachCard({ companyId }: { companyId: string }) {
  const [messages, setMessages] = useState<OutreachMessageView[] | null>(null);
  const [campaign, setCampaign] = useState<CampaignRef | null>(null);
  const [error, setError] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(false);
    try {
      const out = await outreachApi.companyOutreach(companyId);
      if (ticket === latest.current) {
        setMessages(out.messages);
        setCampaign(out.campaign ?? null);
      }
    } catch {
      if (ticket === latest.current) setError(true);
    }
  }, [companyId]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <BentoCard title="Outreach" description="Messages marked as sent to this company." busy={messages === null && !error} bodyClassName="gap-3">
      {error ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="m-0 text-sm leading-[1.55] text-ink">The sent messages could not be loaded.</p>
          <Btn size="sm" variant="sec" onClick={() => void load()}>
            Try again
          </Btn>
        </div>
      ) : messages === null ? (
        <div role="status" aria-label="Loading sent messages" className="flex flex-col gap-2.5">
          <SkeletonBlock className="h-14 w-full" />
        </div>
      ) : messages.length === 0 ? (
        <>
          <CompanyCampaignLine campaign={campaign} />
          <p className="m-0 text-sm leading-[1.55] text-ink-muted">No message has been marked as sent for this company yet. It shows here after a person marks an exported draft as sent.</p>
        </>
      ) : (
        <>
          <CompanyCampaignLine campaign={campaign} />
          <ul aria-label="Sent messages" className="m-0 flex list-none flex-col gap-2 p-0">
            {messages.map((m) => (
              <CompanyOutreachItem key={m.id} message={m} onSaved={(saved) => setMessages((all) => (all ? all.map((x) => (x.id === saved.id ? saved : x)) : all))} />
            ))}
          </ul>
          <Link href="/outreach" className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-link underline underline-offset-[3px]">
            See all sent messages
          </Link>
        </>
      )}
    </BentoCard>
  );
}
