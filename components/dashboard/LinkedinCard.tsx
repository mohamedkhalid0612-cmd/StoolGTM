import Link from "next/link";
import { ArrowRight, CircleCheck, OctagonX, Pause, PowerOff, type LucideIcon } from "lucide-react";
import type { LinkedinHomeNumbers } from "@/lib/contracts/linkedin";
import { cx } from "@/lib/ui/cx";
import { homeBadge, homeFigures, linkedinQueueHref } from "@/lib/ui/linkedin";
import { ToneBadge } from "@/components/linkedin/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";

const BADGE_ICON: Record<"Off" | "Stopped" | "Paused" | "On", LucideIcon> = { Off: PowerOff, Stopped: OctagonX, Paused: Pause, On: CircleCheck };

/**
 * The LinkedIn companion card of Home (CR-016 phase E2): numbers only, never a name. Requested and Connected count companies; the acceptance rate is connected over requested and reads
 * "n/a" until a request has gone out. A badge says whether the companion is Off, Stopped (kill switch), Paused or On. Drawn only when the server sent the numbers (an answer written before this phase has none,
 * and then nothing is drawn), beside the outreach cards.
 */
export function LinkedinCard({ numbers }: { numbers: LinkedinHomeNumbers | null | undefined }) {
  if (!numbers) return null;
  const badge = homeBadge(numbers);
  const figures = homeFigures(numbers);
  return (
    <div className="col-span-full flex min-w-0 flex-col">
      <BentoCard
        title="LinkedIn companion"
        description="What the companion on your computer is working on."
        actions={
          <ToneBadge tone={badge.tone} icon={BADGE_ICON[badge.label]}>
            {badge.label}
          </ToneBadge>
        }
        bodyClassName="gap-4"
      >
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3 xl:grid-cols-6">
          {figures.map((f) => (
            <div key={f.key} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[13px] font-semibold text-ink-muted">{f.label}</dt>
              <dd className="m-0 flex min-w-0 flex-col gap-0.5">
                <b className={cx("text-[2rem] leading-none font-medium tracking-[-0.03em] tabular-nums", f.attention ? "text-warning" : "text-ink")}>
                  {f.value}
                  {f.value === "n/a" ? <span className="sr-only"> (no connection request has gone out yet)</span> : null}
                </b>
                <span className="text-xs leading-snug text-ink-muted">{f.note}</span>
              </dd>
            </div>
          ))}
        </dl>
        <Link href={linkedinQueueHref()} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-link underline underline-offset-[3px]">
          Open the LinkedIn queue
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </BentoCard>
    </div>
  );
}
