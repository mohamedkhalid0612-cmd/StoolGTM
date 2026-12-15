"use client";

import Link from "next/link";
import type { CampaignList as CampaignListData, CampaignView } from "@/lib/contracts/campaign";
import { campaignEmptyWords, campaignHref, CAMPAIGN_FILTER_VIEW, filterCount, funnelSummary, FUNNEL_STEPS, type CampaignFilter } from "@/lib/ui/campaign";
import { longDay } from "@/lib/ui/date-range";
import { Btn } from "@/components/companies/Btn";
import { PillButton } from "@/components/ui/Pill";
import { CAMPAIGN_NAME_LINK, CampaignChannelWords, CampaignStatusChip } from "./parts";

const createdDay = (c: Pick<CampaignView, "created_at">) => longDay(c.created_at.slice(0, 10));

/**
 * The campaigns as a table from 768 px up: the name (a link) with its channel, the status and the eight numbers of the funnel, each as a column of its own.
 * Every number is a figure in the cell, so nothing here depends on a chart or on colour.
 */
export function CampaignTable({ campaigns }: { campaigns: readonly CampaignView[] }) {
  return (
    <div role="region" aria-label="Campaigns" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className="w-full min-w-[56rem] border-collapse text-[13.5px]">
        <caption className="sr-only">Campaigns, newest first, with their channel, their status and how many companies are at each step</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold text-ink-muted">
            <th scope="col" className="px-3.5 py-3 text-left font-semibold whitespace-nowrap">Campaign</th>
            <th scope="col" className="px-2 py-3 text-left font-semibold whitespace-nowrap">Status</th>
            {FUNNEL_STEPS.map((s) => (
              <th key={s.key} scope="col" className="px-2 py-3 text-right font-semibold">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => (
            <tr key={c.id} className="border-t border-line align-top leading-6">
              <th scope="row" className="min-w-[200px] px-3.5 py-3 text-left font-normal text-ink">
                <Link href={campaignHref(c.id)} className={CAMPAIGN_NAME_LINK}>
                  {c.name}
                </Link>
                <span className="mt-[3px] block text-xs leading-snug font-normal text-ink-muted">
                  <CampaignChannelWords channel={c.channel} /> · Made {createdDay(c)}
                </span>
              </th>
              <td className="px-2 py-3">
                <CampaignStatusChip status={c.status} />
              </td>
              {FUNNEL_STEPS.map((s) => (
                <td key={s.key} className="px-2 py-3 text-right tabular-nums">
                  {c.funnel[s.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same campaigns as cards on a phone: name, channel, status, then the eight numbers in two columns. */
export function CampaignCards({ campaigns }: { campaigns: readonly CampaignView[] }) {
  return (
    <ul aria-label="Campaigns" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {campaigns.map((c) => (
        <li key={c.id}>
          <article aria-label={`${c.name}: ${funnelSummary(c.funnel)}`} className="flex flex-col gap-1.5 rounded-card bg-surface p-5 shadow-card">
            <Link href={campaignHref(c.id)} className="inline-flex min-h-11 items-center self-start text-[15.5px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
              {c.name}
            </Link>
            <span className="-mt-1 block text-[13.5px] text-ink-muted">
              <CampaignChannelWords channel={c.channel} /> · Made {createdDay(c)}
            </span>
            <span className="mt-1">
              <CampaignStatusChip status={c.status} />
            </span>
            <dl className="m-0 mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
              {FUNNEL_STEPS.map((s) => (
                <div key={s.key} className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[12.5px] text-ink-muted">{s.label}</dt>
                  <dd className="m-0 text-sm font-medium tabular-nums">{c.funnel[s.key]}</dd>
                </div>
              ))}
            </dl>
          </article>
        </li>
      ))}
    </ul>
  );
}

/** The three filters: Active, Archived, All. They only narrow the list; the numbers are the server's counts for the whole organization. */
export function CampaignFilterBar({ value, counts, onChange }: { value: CampaignFilter; counts: CampaignListData["counts"] | null; onChange: (f: CampaignFilter) => void }) {
  return (
    <div role="group" aria-label="Filter the campaigns" className="flex flex-wrap gap-2">
      {CAMPAIGN_FILTER_VIEW.map((f) => (
        <PillButton key={f.value} variant="filter" pressed={value === f.value} onClick={() => onChange(f.value)}>
          {counts ? `${f.label} · ${filterCount(counts, f.value)}` : f.label}
        </PillButton>
      ))}
    </div>
  );
}

export function CampaignEmpty({ filter, counts, canCreate, onShowAll }: { filter: CampaignFilter; counts: CampaignListData["counts"]; canCreate: boolean; onShowAll: () => void }) {
  const words = campaignEmptyWords(filter, counts, canCreate);
  const any = counts.active + counts.archived > 0;
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h2 className="m-0 text-base leading-snug font-bold text-ink">{words.title}</h2>
      <p className="m-0 max-w-xl text-sm text-pretty text-ink-muted">{words.body}</p>
      {any && filter !== "all" ? (
        <div className="mt-1">
          <Btn variant="ghost" onClick={onShowAll}>
            Show all campaigns
          </Btn>
        </div>
      ) : null}
    </div>
  );
}

export function CampaignSkeleton() {
  return (
    <div role="status" aria-label="Loading campaigns" className="flex flex-col gap-3">
      <div aria-hidden className="h-11 w-[300px] max-w-full animate-pulse rounded-full bg-surface-sunken" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} aria-hidden className="h-11 animate-pulse rounded-[10px] bg-surface-sunken" />
      ))}
    </div>
  );
}
