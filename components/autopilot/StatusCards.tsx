"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, Pause, Play } from "lucide-react";
import type { AutopilotSettingsView, AutopilotStatus } from "@/lib/contracts/autopilot";
import { autopilotApi } from "@/lib/ui/api-autopilot";
import {
  AUTOPILOT_ADMIN_CONTROL_NOTE,
  AUTOPILOT_COMPANION_HREF,
  autopilotHeldHref,
  autopilotStatusModel,
  BLOCKED_LINK_TEXT,
  AUTOPILOT_REPLIES_HREF,
  controlModel,
  dayNumberRows,
  daySentences,
  heldTotalWords,
  lastRanWords,
  meetingsNote,
  pausedWords,
  repliesWaitingNote,
  waitingForContactWords,
  type ControlAction,
} from "@/lib/ui/autopilot";
import { timeAgo } from "@/lib/ui/shell-notifications";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BODY, LINK, NOTE } from "@/components/linkedin/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { AutopilotStateChip } from "./parts";

/**
 * The state in words, and what to do about it: the chip, one or two sentences, the reasons a blocked Autopilot cannot send (each reason is a sentence, with a link to the companion's
 * settings), the two figures that wait for a person or for a contact, and when it last ran. Pure markup (no request), so every state is tested without a browser.
 */
export function StatusSummary({ status, settings, canSeeHeld, now }: { status: AutopilotStatus; settings: Pick<AutopilotSettingsView, "pause_reason">; canSeeHeld: boolean; now: Date }) {
  const model = autopilotStatusModel(status);
  const text = model.key === "PAUSED" ? pausedWords(settings) : model.text;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <AutopilotStateChip model={model} />
        <p className={`${BODY} min-w-0 flex-1 basis-60`}>{text}</p>
      </div>
      {model.reasons.length > 0 ? (
        <div className="flex flex-col gap-2">
          <ul aria-label="Why Autopilot is blocked" className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
            {model.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <Link href={AUTOPILOT_COMPANION_HREF} className={`${LINK} inline-flex min-h-11 items-center gap-1.5 self-start text-sm`}>
            {BLOCKED_LINK_TEXT}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      ) : null}
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[13px] font-semibold text-ink-muted">Waiting for a contact</dt>
          <dd className="m-0 flex min-w-0 flex-col gap-0.5">
            <b className="text-[2rem] leading-none font-medium tracking-[-0.03em] text-ink tabular-nums">{status.waiting_for_contact}</b>
            <span className="text-xs leading-snug text-ink-muted">{waitingForContactWords(status.waiting_for_contact)}</span>
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[13px] font-semibold text-ink-muted">Held for a person</dt>
          <dd className="m-0 flex min-w-0 flex-col gap-0.5">
            <b className={`text-[2rem] leading-none font-medium tracking-[-0.03em] tabular-nums ${status.held_total > 0 ? "text-warning" : "text-ink"}`}>{status.held_total}</b>
            <span className="text-xs leading-snug text-ink-muted">{heldTotalWords(status.held_total)}</span>
            {canSeeHeld && status.held_total > 0 ? (
              <a href={autopilotHeldHref()} className={`${LINK} inline-flex min-h-11 items-center text-xs`}>
                See the held messages
              </a>
            ) : null}
          </dd>
        </div>
        {/* CR-018 F3/F4: replies that wait for a person, and meetings booked. Numbers only, and only when the server sent them. */}
        {status.replies_waiting !== undefined ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[13px] font-semibold text-ink-muted">Replies waiting for you</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-0.5">
              <b className={`text-[2rem] leading-none font-medium tracking-[-0.03em] tabular-nums ${status.replies_waiting > 0 ? "text-warning" : "text-ink"}`}>{status.replies_waiting}</b>
              <span className="text-xs leading-snug text-ink-muted">{repliesWaitingNote(status.replies_waiting)}</span>
              {canSeeHeld && status.replies_waiting > 0 ? (
                <Link href={AUTOPILOT_REPLIES_HREF} className={`${LINK} inline-flex min-h-11 items-center text-xs`}>
                  See the replies
                </Link>
              ) : null}
            </dd>
          </div>
        ) : null}
        {status.meetings_total !== undefined ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[13px] font-semibold text-ink-muted">Meetings booked</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-0.5">
              <b className="text-[2rem] leading-none font-medium tracking-[-0.03em] text-ink tabular-nums">{status.meetings_total}</b>
              <span className="text-xs leading-snug text-ink-muted">{meetingsNote(status.meetings_total)}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      <p className={NOTE}>{lastRanWords(status.last_tick_at, timeAgo, now)}</p>
    </div>
  );
}

/**
 * Pause or Resume (Admin), with the plain consequence said before the click. The button is dimmed, never hidden, when it cannot work (Autopilot is off), and the sentence says why. The
 * server checks the role and the state again; its own words are shown when a call is refused. A Reviewer or Researcher sees one sentence and no button.
 */
export function ControlSection({ settings, canEdit, onChanged }: { settings: Pick<AutopilotSettingsView, "enabled" | "paused">; canEdit: boolean; onChanged: (next: AutopilotSettingsView) => void | Promise<void> }) {
  const model = controlModel(settings);
  const [busy, setBusy] = useState<ControlAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const whyId = useId();

  async function run(action: ControlAction) {
    if (busy || model.reason !== null) return;
    setProblem(null);
    setBusy(action);
    try {
      await onChanged(await autopilotApi.control(action)); // the page reads the status again before the button is free
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : "That could not be done. Nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  if (!canEdit) return <p className={`${NOTE} border-t border-line pt-4`}>{AUTOPILOT_ADMIN_CONTROL_NOTE}</p>;
  const Icon = model.action === "PAUSE" ? Pause : Play;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      {problem ? (
        <Banner tone="danger" title="Not done">
          {problem}
        </Banner>
      ) : null}
      <div>
        <Btn variant={model.action === "RESUME" ? "pri" : "sec"} onClick={() => void run(model.action)} loading={busy === model.action} aria-disabled={model.reason !== null || undefined} aria-describedby={whyId}>
          <Icon aria-hidden className="size-4" />
          {model.label}
        </Btn>
      </div>
      <p id={whyId} className={NOTE}>
        {model.reason ?? model.consequence}
      </p>
    </div>
  );
}

/** The state, what waits for a person, and Pause or Resume. */
export function StatusCard({
  status,
  settings,
  canEdit,
  canSeeHeld,
  now,
  onChanged,
}: {
  status: AutopilotStatus;
  settings: AutopilotSettingsView;
  canEdit: boolean;
  canSeeHeld: boolean;
  now: Date;
  onChanged: (next: AutopilotSettingsView) => void | Promise<void>;
}) {
  return (
    <BentoCard title="Status" description="Whether Autopilot is working, and how to stop it." bodyClassName="gap-4">
      <StatusSummary status={status} settings={settings} canSeeHeld={canSeeHeld} now={now} />
      <ControlSection settings={settings} canEdit={canEdit} onChanged={onChanged} />
    </BentoCard>
  );
}

/** Today's seven numbers as a list (and, when the server sent them, the people and reply numbers as sentences), with "x of y today" on the two rows a daily number limits. Numbers only: no name, no link, no text. */
export function NumbersList({ status, settings }: { status: Pick<AutopilotStatus, "today">; settings: Pick<AutopilotSettingsView, "discovery_runs_per_day" | "companies_per_day"> | null }) {
  const rows = dayNumberRows(status.today, settings);
  const more = daySentences(status.today);
  return (
    <div className="flex flex-col gap-4">
      <dl className="m-0 flex flex-col gap-2.5">
        {rows.map((r) => (
          <div key={r.key} className="flex min-w-0 items-start justify-between gap-4 border-b border-line pb-2.5">
            <dt className="min-w-0 flex-1 text-[13.5px] text-ink">
              {r.label}
              <span className="block text-xs text-ink-muted">{r.note}</span>
            </dt>
            <dd className="m-0 flex shrink-0 flex-col items-end text-sm font-semibold text-ink tabular-nums">
              <span className="whitespace-nowrap">{r.limitText ?? r.value}</span>
              {r.full ? <span className="text-xs font-normal text-ink-muted">number used up</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {/* CR-018 F2 to F4: what the people and reply switches did today, as sentences (only the numbers the server sent). */}
      {more.length > 0 ? (
        <ul aria-label="People and replies today" className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13.5px] leading-snug text-ink">
          {more.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function NumbersCard({ status, settings }: { status: AutopilotStatus; settings: AutopilotSettingsView }) {
  return (
    <BentoCard title="Today's numbers" description="What Autopilot did today. A day runs on the time zone of your LinkedIn settings.">
      <NumbersList status={status} settings={settings} />
    </BentoCard>
  );
}
