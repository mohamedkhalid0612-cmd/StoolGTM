"use client";

import { Ban, CircleCheck, CircleHelp, CircleX, Clock, ExternalLink, HandHelping, Hourglass, LoaderCircle, OctagonAlert, Pause, PowerOff, Unlink, UserRoundCheck, UserRoundX, type LucideIcon } from "lucide-react";
import type { ConnectionState, TaskState } from "@/lib/contracts/linkedin";
import { CONNECTION_INFO, isSafeLink, linkText, TASK_STATE_INFO, type CompanionStatus, type CompanionStatusKey, type LinkedinTone } from "@/lib/ui/linkedin";
import { Chip } from "@/components/ui/Chip";

/**
 * The small pieces the LinkedIn companion screens share (CR-016 phase E2): the settings page, the contacts of a company page, the approval view, the queue and Home all use the same
 * words, icons and chips. Meaning is never colour alone: every chip has an icon and words. A contact's name and profile link only ever appear in screens that a Reviewer or Admin can open.
 */

/** The look of a text box, a select and a time box on these screens (the same as the Mark as sent form). */
export const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] aria-[invalid=true]:shadow-[inset_0_0_0_2px_var(--p-danger)] disabled:cursor-not-allowed disabled:opacity-60";
export const FIELD_LABEL = "text-[13px] font-semibold text-ink";
export const NOTE = "m-0 text-[13px] leading-snug text-ink-muted";
export const BODY = "m-0 text-sm leading-[1.55] text-ink";
export const LINK = "font-semibold text-link underline underline-offset-[3px]";

const CONNECTION_ICON: Record<ConnectionState, LucideIcon> = {
  NOT_CONNECTED: Unlink,
  REQUEST_QUEUED: Clock,
  REQUEST_PENDING: Hourglass,
  CONNECTED: UserRoundCheck,
  NOT_ACCEPTED: UserRoundX,
  UNKNOWN: CircleHelp,
};

/** A contact's connection state in words (K1), with what it means when pointed at or focused. */
export function ConnectionChip({ state }: { state: ConnectionState }) {
  const info = CONNECTION_INFO[state];
  return <Chip tone={info.tone} icon={CONNECTION_ICON[state]} label={info.label} description={info.description} />;
}

const TASK_ICON: Record<TaskState, LucideIcon> = {
  QUEUED: Clock,
  WAITING_FOR_CONNECTION: Hourglass,
  CLAIMED: LoaderCircle,
  COMPLETED: CircleCheck,
  FAILED: CircleX,
  CANCELLED: Ban,
  NEEDS_PERSON: HandHelping,
};

/** A task's state in words. */
export function TaskStateChip({ state }: { state: TaskState }) {
  const info = TASK_STATE_INFO[state];
  return <Chip tone={info.tone} icon={TASK_ICON[state]} label={info.label} description={info.description} />;
}

const STATUS_ICON: Record<CompanionStatusKey, LucideIcon> = { OFF: PowerOff, STOPPED: OctagonAlert, PAUSED: Pause, ON: CircleCheck };

/** Off, Stopped (kill switch), Paused or On, as a chip. */
export function CompanionStatusChip({ status }: { status: Pick<CompanionStatus, "key" | "label" | "tone" | "text"> }) {
  return <Chip tone={status.tone} icon={STATUS_ICON[status.key]} label={status.label} description={status.text} />;
}

/** A small tone-coloured badge for Home (no explanation box: the card says it in words next to it). */
const BADGE_TONE: Record<LinkedinTone, string> = {
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-sunken text-ink-muted",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};
export function ToneBadge({ tone, icon: Icon, children }: { tone: LinkedinTone; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className={`inline-flex h-6 items-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-xs font-semibold whitespace-nowrap ${BADGE_TONE[tone]}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
      {children}
    </span>
  );
}

/**
 * A contact's profile link, as a plain link that opens in the person's own browser in a new tab. It is shown as text, never fetched or previewed by us, and nothing is stored about a click.
 * Only an `https://` address becomes a link; anything else is shown as plain text.
 */
export function ProfileLink({ url, className }: { url: string; className?: string }) {
  if (!isSafeLink(url)) return <span className={className ?? "[overflow-wrap:anywhere]"}>{url}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={className ?? "inline-flex min-h-11 items-center gap-1.5 font-medium text-link underline underline-offset-[3px] [overflow-wrap:anywhere]"}>
      <span className="[overflow-wrap:anywhere]">{linkText(url)}</span>
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
