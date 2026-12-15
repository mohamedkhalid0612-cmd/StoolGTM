"use client";

import { useEffect, useRef, useState } from "react";
import { Ban, Building2, CalendarCheck, CalendarClock, Check, CircleSlash, Clock, CornerDownRight, Mail, MailX, MessageSquare, Pause, Reply, type LucideIcon } from "lucide-react";
import type { OutreachChannel, OutreachCompanyNote, OutreachMessageView, OutreachOutcome } from "@/lib/contracts/outreach";
import { outreachApi } from "@/lib/ui/api-cr015";
import { FOLLOW_UP_TAG, FOLLOW_UP_TAG_DESCRIPTION } from "@/lib/ui/followup";
import { channelWords, COMPANY_NOTE_INFO, fromChoice, OUTCOME_CHOICES, OUTCOME_INFO, toChoice, type OutcomeChoice } from "@/lib/ui/outreach";
import { Chip } from "@/components/ui/Chip";
import { PillSelect } from "@/components/ui/Pill";

/**
 * The small pieces the outreach screens share (CR-015 phase A): the Outreach page, the Mark as sent box of the approval view and the company page all use
 * the same words, icons and outcome selector. Meaning is never colour alone: every chip has an icon and words.
 */

const OUTCOME_ICON: Record<OutcomeChoice, LucideIcon> = { "": Clock, REPLIED: Reply, MEETING: CalendarCheck, NO_REPLY: CircleSlash, BOUNCED: MailX };

/** A read-only outcome (a person who may not change it, and the company page). "Waiting for outcome" when there is none. */
export function OutcomeChip({ outcome }: { outcome: OutreachOutcome | null }) {
  const info = OUTCOME_INFO[toChoice(outcome)];
  return <Chip tone={info.tone} icon={OUTCOME_ICON[toChoice(outcome)]} label={info.label} description={info.description} />;
}

const NOTE_ICON: Record<OutreachCompanyNote, LucideIcon> = { ON_HOLD: Pause, SUPPRESSED: Ban, BLOCKED_EXISTING_CLIENT: Building2 };
const NOTE_TONE: Record<OutreachCompanyNote, "warning" | "danger" | "info"> = { ON_HOLD: "warning", SUPPRESSED: "danger", BLOCKED_EXISTING_CLIENT: "info" };

/** The hold, the do-not-contact entry or the client record placed after the message was sent. It sits next to the message and hides nothing. */
export function NoteChip({ note }: { note: OutreachCompanyNote }) {
  const info = COMPANY_NOTE_INFO[note];
  return <Chip tone={NOTE_TONE[note]} icon={NOTE_ICON[note]} label={info.label} description={info.description} />;
}

/**
 * The small "Follow-up" tag (CR-015 phase D): this message, draft or row is the follow-up to a first message that was already sent. It sits beside the company
 * name in the Outreach list, the approval queue and the approval view. Words and an icon, never colour alone.
 */
export function FollowUpTag({ className }: { className?: string }) {
  return <Chip tone="info" icon={CornerDownRight} label={FOLLOW_UP_TAG} description={FOLLOW_UP_TAG_DESCRIPTION} className={className} />;
}

/** The follow-up date has arrived and there is no outcome yet. */
export function DueChip() {
  return <Chip tone="warning" icon={CalendarClock} label="Due" description="The follow-up date has arrived and no outcome is recorded yet." />;
}

/** "Email" or "LinkedIn" with a small icon (the words carry the meaning). */
export function ChannelWords({ channel }: { channel: OutreachChannel }) {
  const Icon = channel === "email" ? Mail : MessageSquare;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" />
      {channelWords(channel)}
    </span>
  );
}

const SAVED_SHOWN_MS = 4000;

/**
 * The outcome selector (FR-OUT-1): None yet, Replied, Meeting booked, No reply, Bounced. Choosing one saves at once: the select stays as it was and shows
 * "Saving…" until the server answers, then "Saved" for a few seconds. A refusal or a failure shows the server's plain sentence and leaves the outcome as it
 * was, so what is on screen is always what is stored. A native `<select>`: it works with the keyboard, a screen reader and the phone's own picker.
 *
 * `label` names the select for screen readers ("Outcome for Northwind Logistics"); `showLabel` writes it on screen too (the approval view).
 */
export function OutcomeSelect({
  message,
  onSaved,
  label,
  showLabel = false,
}: {
  message: Pick<OutreachMessageView, "id" | "outcome" | "company_name">;
  onSaved: (saved: OutreachMessageView) => void;
  label?: string;
  showLabel?: boolean;
}) {
  const [pending, setPending] = useState<OutcomeChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), SAVED_SHOWN_MS);
    return () => clearTimeout(t);
  }, [saved]);

  async function choose(value: string) {
    const next = fromChoice(value);
    if (next === undefined || next === message.outcome || busy.current) return;
    busy.current = true;
    setPending(toChoice(next));
    setError(null);
    setSaved(false);
    try {
      onSaved(await outreachApi.setOutcome(message.id, next));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The outcome could not be saved. Nothing was changed. Please try again.");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  const status = pending !== null ? "Saving…" : saved ? "Saved" : "";

  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <PillSelect
        label={label ?? `Outcome for ${message.company_name}`}
        showLabel={showLabel}
        value={pending ?? toChoice(message.outcome)}
        onChange={(v) => void choose(v)}
        options={OUTCOME_CHOICES}
        className={showLabel ? "flex-wrap" : undefined}
      />
      {/* Always in the page, so a screen reader hears the change; out of sight while there is nothing to say. */}
      <p role="status" aria-live="polite" className={status ? `m-0 inline-flex items-center gap-1 text-[13px] leading-snug font-semibold ${saved && pending === null ? "text-success" : "text-ink-muted"}` : "sr-only"}>
        {saved && pending === null ? <Check aria-hidden className="size-3.5" strokeWidth={2.4} /> : null}
        {status}
      </p>
      {error ? (
        <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
