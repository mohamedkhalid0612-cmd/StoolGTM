import type { CampaignFunnel } from "@/lib/contracts/campaign";
import { funnelNote, funnelRows } from "@/lib/ui/campaign";
import { BentoCard } from "@/components/ui/bento/BentoCard";

/**
 * The funnel of one campaign as eight plain figures, each with a simple bar (CR-015 phase C, decision 9). The bars share one scale, so they can be compared at a
 * glance; the figure and the words beside each bar say the same thing, so the bar is never the only carrier (it is hidden from screen readers and carries no
 * colour meaning). Companies, Researched, Draft ready and Approved count the companies in the campaign now; Sent, Replied, Meetings and Follow-ups due count what
 * was marked as sent while a company was in it, so a later removal never rewrites them.
 */
export function FunnelBars({ funnel }: { funnel: CampaignFunnel }) {
  const rows = funnelRows(funnel);
  const note = funnelNote(funnel);
  return (
    <BentoCard title="Funnel" description="How far the companies in this campaign have come" bodyClassName="gap-4">
      <ol aria-label="Funnel, eight steps" className="m-0 flex list-none flex-col gap-3.5 p-0">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 md:grid-cols-[17rem_3.5rem_minmax(0,1fr)_15rem]">
            <div className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{r.label}</span>
              <span className="block text-xs leading-snug text-ink-muted">{r.hint}</span>
            </div>
            <b className="text-right text-xl font-medium tracking-[-0.01em] tabular-nums text-ink">{r.value}</b>
            <div aria-hidden className="col-span-2 h-2.5 overflow-hidden rounded-full bg-surface-sunken md:col-span-1">
              <div className="h-full rounded-full bg-brand" style={{ width: `${r.percent}%` }} />
            </div>
            <span className="col-span-2 text-[13px] leading-snug text-ink-muted md:col-span-1">{r.detail}</span>
          </li>
        ))}
      </ol>
      {note ? <p className="m-0 text-[13px] leading-snug text-ink-muted">{note}</p> : null}
    </BentoCard>
  );
}
