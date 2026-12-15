import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { OutreachNumbers } from "@/lib/contracts/outreach";
import { cx } from "@/lib/ui/cx";
import { OUTREACH_CARDS, outreachCardNote, outreachCardValue, rateText, type OutreachCardDef } from "@/lib/ui/outreach";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";

/**
 * One outreach figure of Home (CR-015 phase A): Leads, Contacted, Replied, Meetings, Reply rate or Follow-ups due. The figure is a count from the server
 * (never from an event log); the reply rate is `replyRate` of the contract, "n/a" when nothing was contacted. A card that has a page to open (Leads,
 * Contacted, Follow-ups due) has its title as a link that stretches over the whole card, as the KPI cards above do.
 */
function OutreachKpiCard({ def, numbers }: { def: OutreachCardDef; numbers: OutreachNumbers }) {
  const value = outreachCardValue(def.key, numbers);
  const isRate = def.key === "rate";
  return (
    <BentoCard
      title={
        def.href ? (
          <Link href={def.href} className="text-ink no-underline after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none">
            {def.title}
            <span className="sr-only"> · {def.linkWords}</span>
          </Link>
        ) : (
          def.title
        )
      }
      description={outreachCardNote(def.key, numbers)}
      actions={def.href ? <ArrowUpRight aria-hidden className="size-[18px] shrink-0 text-ink-muted max-sm:size-4" strokeWidth={1.9} /> : undefined}
      className={cx(
        "min-h-[10.5rem] [&_h2+div]:mt-1 [&_h2+div]:leading-4 max-sm:p-[18px] max-sm:[&_h2+div]:text-xs max-sm:[&_h2]:text-base",
        def.href && "has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus",
      )}
      bodyClassName="justify-end gap-2.5!"
    >
      <KpiLine>
        {isRate && value === null ? (
          <b className="text-[2.5rem] leading-none font-medium tracking-[-0.04em] text-ink max-sm:text-[2rem]">
            n/a<span className="sr-only"> (nothing has been contacted yet)</span>
          </b>
        ) : (
          // The rate keeps its decimal ("28.6%"), so it is shown at once instead of counting up through whole numbers.
          <KpiValue value={value} size="md" format={isRate ? rateText : undefined} animate={!isRate} className="max-sm:text-[2rem]" />
        )}
      </KpiLine>
    </BentoCard>
  );
}

/**
 * The outreach numbers of Home, drawn only when the server sent them (`summary.outreach`; an answer written before CR-015 has none, and then nothing is
 * drawn). Six cards in the Bento style: two by three on a phone, three by two on a tablet, one row of six from 1,280 px.
 */
export function OutreachCards({ numbers }: { numbers: OutreachNumbers | null | undefined }) {
  if (!numbers) return null;
  return (
    <section aria-labelledby="home-outreach" className="col-span-full flex min-w-0 flex-col gap-3">
      <h2 id="home-outreach" className="m-0 text-[15px] font-semibold text-ink-muted">
        Outreach
      </h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        {OUTREACH_CARDS.map((def) => (
          <OutreachKpiCard key={def.key} def={def} numbers={numbers} />
        ))}
      </div>
    </section>
  );
}
