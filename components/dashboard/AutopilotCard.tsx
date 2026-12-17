"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { AutopilotStatus } from "@/lib/contracts/autopilot";
import { cx } from "@/lib/ui/cx";
import { AUTOPILOT_HREF, AUTOPILOT_REPLIES_HREF, autopilotHeldHref, autopilotStatusModel, homeFigures } from "@/lib/ui/autopilot";
import { STATE_ICON } from "@/components/autopilot/parts";
import { useAutopilotStatus } from "@/components/autopilot/useAutopilot";
import { ToneBadge } from "@/components/linkedin/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";

/**
 * The Autopilot card of Home (CR-018 phase F1): a badge that says Off, Paused, Blocked or Running, three of today's numbers, and the number of messages held for a person with a link to
 * them (for a Reviewer or Admin; a Researcher sees the number and no link, because the list names companies). CR-018 F3/F4: when the server sent them, two more figures: replies waiting for a person and meetings booked. Numbers only, never a name. Drawn only when the server sent the status: while it is loading, or when it could not be read, nothing is drawn (the same rule as the LinkedIn card
 * beside it), so Home never shows a made-up zero.
 */
export function AutopilotCard({ status, canSeeHeld = true }: { status: AutopilotStatus | null | undefined; canSeeHeld?: boolean }) {
  if (!status) return null;
  const model = autopilotStatusModel(status);
  const Icon = STATE_ICON[model.key];
  const figures = homeFigures(status);
  return (
    <div className="col-span-full flex min-w-0 flex-col">
      <BentoCard
        title="Autopilot"
        description={model.key === "BLOCKED" ? `${model.text} ${model.reasons.join(" ")}` : model.text}
        actions={
          <ToneBadge tone={model.tone} icon={Icon}>
            {model.label}
          </ToneBadge>
        }
        bodyClassName="gap-4"
      >
        <dl className={cx("m-0 grid grid-cols-2 gap-x-4 gap-y-5", figures.length > 4 ? "md:grid-cols-3 xl:grid-cols-6" : "md:grid-cols-4")}>
          {figures.map((f) => (
            <div key={f.key} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[13px] font-semibold text-ink-muted">{f.label}</dt>
              <dd className="m-0 flex min-w-0 flex-col gap-0.5">
                <b className={cx("text-[2rem] leading-none font-medium tracking-[-0.03em] tabular-nums", f.attention ? "text-warning" : "text-ink")}>{f.value}</b>
                <span className="text-xs leading-snug text-ink-muted">{f.note}</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
          <Link href={AUTOPILOT_HREF} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-[3px]">
            Open Autopilot
            <ArrowRight aria-hidden className="size-4" />
          </Link>
          {canSeeHeld && status.held_total > 0 ? (
            <Link href={autopilotHeldHref()} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-[3px]">
              See the {status.held_total === 1 ? "held message" : "held messages"}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          ) : null}
          {/* CR-018 F3/F4: a Reviewer or Admin goes straight to the replies that wait for them; a Researcher sees the number only. */}
          {canSeeHeld && (status.replies_waiting ?? 0) > 0 ? (
            <Link href={AUTOPILOT_REPLIES_HREF} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-[3px]">
              See the {status.replies_waiting === 1 ? "reply" : "replies"} waiting for you
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          ) : null}
        </div>
      </BentoCard>
    </div>
  );
}

/** Reads the status by itself (every role may read it) and draws the card; an answer that could not be read draws nothing. */
export function AutopilotHomeCard({ canSeeHeld }: { canSeeHeld: boolean }) {
  const { status } = useAutopilotStatus();
  return <AutopilotCard status={status} canSeeHeld={canSeeHeld} />;
}
