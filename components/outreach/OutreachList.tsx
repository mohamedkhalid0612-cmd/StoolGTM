"use client";

import Link from "next/link";
import type { OutreachFilter, OutreachList as OutreachListData, OutreachMessageView } from "@/lib/contracts/outreach";
import { longDay } from "@/lib/ui/date-range";
import { followUpBlockModel, isFollowUp } from "@/lib/ui/followup";
import { emptyWords, OUTREACH_FILTER_VIEW } from "@/lib/ui/outreach";
import { CampaignLine } from "@/components/campaigns/parts";
import { Btn } from "@/components/companies/Btn";
import { PillButton } from "@/components/ui/Pill";
import { FollowUpField } from "./FollowUp";
import { FollowUpDraftBlock } from "./FollowUpDraftBlock";
import { ChannelWords, NoteChip, OutcomeChip, OutcomeSelect } from "./parts";

const NAME_LINK = "relative font-semibold text-link underline underline-offset-[3px] after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

/** The outcome: a selector for a person who may change it (Reviewer or Admin), words for everyone else. */
function Outcome({ message, onSaved }: { message: OutreachMessageView; onSaved: (m: OutreachMessageView) => void }) {
  return message.can_update ? <OutcomeSelect message={message} onSaved={onSaved} /> : <OutcomeChip outcome={message.outcome} source={message.outcome_source} />;
}

const draftHref = (m: OutreachMessageView) => `/approvals/${encodeURIComponent(m.draft_id)}`;
/** "View draft" for a first message, and for a follow-up the same link named for what it is. */
const viewLabel = (m: OutreachMessageView) => `View the ${isFollowUp(m) ? "follow-up" : "draft"} sent to ${m.company_name}`;
/** The column (and the card row) of the follow-up message is drawn when any message carries something to say about one (answers written before phase D carry nothing). */
const hasFollowUps = (items: readonly OutreachMessageView[]) => items.some((m) => followUpBlockModel(m) !== null);
const companyHref = (m: OutreachMessageView) => `/companies/${encodeURIComponent(m.company_id)}`;

/** The sent messages as a table from 768 px up. The company name opens the company; the last column opens the draft that was sent. */
export function OutreachTable({ items, onSaved }: { items: readonly OutreachMessageView[]; onSaved: (m: OutreachMessageView) => void }) {
  const withFollowUps = hasFollowUps(items);
  return (
    <div role="region" aria-label="Sent messages" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className={`w-full border-collapse text-[13.5px] ${withFollowUps ? "min-w-[62rem]" : "min-w-[50rem]"}`}>
        <caption className="sr-only">Sent messages, newest first, with the company, when and where each was sent, its outcome and its follow-up date</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold whitespace-nowrap text-ink-muted">
            <th scope="col" className="px-3 py-3 text-left font-semibold">Company</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Sent</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Where</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Outcome</th>
            <th scope="col" className="px-3 py-3 text-left font-semibold">Follow-up</th>
            {withFollowUps ? (
              <th scope="col" className="px-3 py-3 text-left font-semibold">
                Follow-up message
              </th>
            ) : null}
            <th scope="col" className="px-3 py-3 text-right font-semibold">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((m) => (
            <tr key={m.id} className="border-t border-line align-top leading-6">
              <th scope="row" className="min-w-[200px] px-3 py-3 text-left font-normal text-ink">
                <Link href={companyHref(m)} className={NAME_LINK}>
                  {m.company_name}
                </Link>
                <span className="mt-[3px] block text-xs leading-snug font-normal text-ink-muted [overflow-wrap:anywhere]">
                  {m.domain} · {m.country}
                </span>
                {m.campaign ? <CampaignLine campaign={m.campaign} className="mt-1 block text-xs leading-snug font-normal text-ink-muted" /> : null}
                {m.company_note ? (
                  <span className="mt-1.5 block">
                    <NoteChip note={m.company_note} />
                  </span>
                ) : null}
              </th>
              <td className="px-3 py-3 whitespace-nowrap">
                <time dateTime={m.sent_on} className="tabular-nums">
                  {longDay(m.sent_on)}
                </time>
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                <ChannelWords channel={m.channel} />
              </td>
              <td className="px-3 py-2.5">
                <Outcome message={m} onSaved={onSaved} />
              </td>
              <td className="px-3 py-3">
                <FollowUpField message={m} onSaved={onSaved} />
              </td>
              {withFollowUps ? (
                <td className="px-3 py-2.5">
                  <FollowUpDraftBlock message={m} onSaved={onSaved} />
                </td>
              ) : null}
              <td className="px-3 py-2 text-right">
                <Btn size="sm" variant="sec" href={draftHref(m)} aria-label={viewLabel(m)}>
                  View draft
                </Btn>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same rows as cards on a phone. */
export function OutreachCards({ items, onSaved }: { items: readonly OutreachMessageView[]; onSaved: (m: OutreachMessageView) => void }) {
  const withFollowUps = hasFollowUps(items);
  return (
    <ul aria-label="Sent messages" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {items.map((m) => (
        <li key={m.id}>
          <article className="flex flex-col gap-1.5 rounded-card bg-surface p-5 shadow-card">
            <Link href={companyHref(m)} className="inline-flex min-h-11 items-center self-start text-[15.5px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
              {m.company_name}
            </Link>
            <span className="-mt-1 block text-[13.5px] text-ink-muted [overflow-wrap:anywhere]">
              {m.domain} · {m.country}
            </span>
            {m.campaign ? <CampaignLine campaign={m.campaign} className="text-[13.5px] leading-snug text-ink-muted [overflow-wrap:anywhere]" /> : null}
            {m.company_note ? <NoteChip note={m.company_note} /> : null}
            <dl className="m-0 mt-1 grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Sent</dt>
                <dd className="m-0 text-sm font-medium">
                  <time dateTime={m.sent_on}>{longDay(m.sent_on)}</time>
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Where</dt>
                <dd className="m-0 text-sm font-medium">
                  <ChannelWords channel={m.channel} />
                </dd>
              </div>
              <div className="col-span-2 flex min-w-0 flex-col gap-1">
                <dt className="text-[12.5px] text-ink-muted">Outcome</dt>
                <dd className="m-0 text-sm font-medium">
                  <Outcome message={m} onSaved={onSaved} />
                </dd>
              </div>
              <div className="col-span-2 flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Follow-up</dt>
                <dd className="m-0 text-sm font-medium">
                  <FollowUpField message={m} onSaved={onSaved} />
                </dd>
              </div>
              {withFollowUps && followUpBlockModel(m) ? (
                <div className="col-span-2 flex min-w-0 flex-col gap-1">
                  <dt className="text-[12.5px] text-ink-muted">Follow-up message</dt>
                  <dd className="m-0 text-sm font-medium">
                    <FollowUpDraftBlock message={m} onSaved={onSaved} />
                  </dd>
                </div>
              ) : null}
            </dl>
            <Btn size="sm" variant="sec" href={draftHref(m)} className="mt-1 self-start" aria-label={viewLabel(m)}>
              View draft
            </Btn>
          </article>
        </li>
      ))}
    </ul>
  );
}

/** The three filters: All, Waiting for outcome, Due. They only narrow the list; the numbers are the server's counts for the whole organization. */
export function OutreachFilterBar({ value, counts, onChange }: { value: OutreachFilter; counts: OutreachListData["counts"] | null; onChange: (f: OutreachFilter) => void }) {
  return (
    <div role="group" aria-label="Filter the sent messages" className="flex flex-wrap gap-2">
      {OUTREACH_FILTER_VIEW.map((f) => (
        <PillButton key={f.value} variant="filter" pressed={value === f.value} onClick={() => onChange(f.value)}>
          {counts ? `${f.label} · ${counts[f.value]}` : f.label}
        </PillButton>
      ))}
    </div>
  );
}

export function OutreachEmpty({ filter, anySent, onShowAll, inCampaign = false }: { filter: OutreachFilter; anySent: boolean; onShowAll: () => void; inCampaign?: boolean }) {
  const words = emptyWords(filter, anySent, inCampaign);
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h2 className="m-0 text-base leading-snug font-bold text-ink">{words.title}</h2>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">{words.body}</p>
      <div className="mt-1">
        {anySent ? (
          filter !== "all" || inCampaign ? (
            <Btn variant="ghost" onClick={onShowAll}>
              Show all sent messages
            </Btn>
          ) : null
        ) : (
          <Btn variant="pri" href="/approvals">
            Go to approvals
          </Btn>
        )}
      </div>
    </div>
  );
}

export function OutreachSkeleton() {
  return (
    <div role="status" aria-label="Loading sent messages" className="flex flex-col gap-3">
      <div aria-hidden className="h-11 w-[360px] max-w-full animate-pulse rounded-full bg-surface-sunken" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} aria-hidden className="h-11 animate-pulse rounded-[10px] bg-surface-sunken" />
      ))}
    </div>
  );
}
