"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, CircleCheck } from "lucide-react";
import type { DraftView } from "@/lib/contracts/draft";
import { OUTREACH_CHANNELS, OUTREACH_NOTHING_SENT_NOTE, type OutreachChannel, type OutreachMessageView } from "@/lib/contracts/outreach";
import { ApiClientError } from "@/lib/ui/api";
import { outreachApi } from "@/lib/ui/api-cr015";
import { localToday, viewerTimeZone } from "@/lib/ui/date-range";
import { followUpBlockModel, isFollowUp } from "@/lib/ui/followup";
import { channelWords, checkMarkSent, markedByWords, MARK_SENT_VIEWER_TEXT, outreachPanelMode, sentDateBounds, sentLine, type FollowUpChoice } from "@/lib/ui/outreach";
import { CampaignLine } from "@/components/campaigns/parts";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { FollowUpField, FollowUpPicker } from "./FollowUp";
import { FollowUpDraftBlock } from "./FollowUpDraftBlock";
import { FollowUpTag, NoteChip, OutcomeChip, OutcomeSelect } from "./parts";

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const FIELD_LABEL = "text-[13px] font-semibold text-ink";
const CHANNEL_OPTIONS = OUTREACH_CHANNELS.map((c) => ({ value: c, label: channelWords(c) }));

/**
 * Mark as sent (CR-015 decisions 1 to 4): the person says where they sent an exported draft and on which day. The product records it; it sends nothing.
 *
 * - The channel has no default. It is pre-ticked only when the draft was copied for that channel in this visit, and the line under it says so.
 * - The date starts as today and cannot be in the future or more than a year back (the same rule as the server, which checks it again).
 * - The button is dimmed, with its reason in words, until a channel is chosen. A refusal from the server is shown in its own words and the page reads the
 *   draft again, so what is on screen is what is stored.
 * - The reminder beside the date (phase B): No reminder (the default), In 3, 5 or 7 days counted from today, or a date of your own. The request leaves
 *   `follow_up_on` out when there is no reminder.
 */
function MarkSentForm({ view, lastCopied, onSent, onStale }: { view: DraftView; lastCopied: OutreachChannel | null; onSent: (m: OutreachMessageView) => void; onStale: () => void }) {
  const uid = useId();
  const today = localToday(viewerTimeZone());
  const bounds = sentDateBounds(today);
  const [chosen, setChosen] = useState<OutreachChannel | "">("");
  const [sentOn, setSentOn] = useState(today);
  const [followUp, setFollowUp] = useState<FollowUpChoice>("none");
  const [followUpDate, setFollowUpDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: "channel" | "sent_on" | "follow_up_on" | "form"; message: string } | null>(null);
  const working = useRef(false);
  const channel: OutreachChannel | "" = chosen || lastCopied || "";
  /** The channel the box chose for the person (nothing chosen yet, and the draft was copied for one in this visit). */
  const suggested = chosen === "" ? lastCopied : null;
  const whyOffId = `${uid}-why`;
  const dateId = `${uid}-date`;
  const dateNoteId = `${uid}-date-note`;

  async function submit() {
    if (working.current) return;
    const check = checkMarkSent({ channel, sentOn, today, followUp: { choice: followUp, date: followUpDate } });
    if (!check.ok) {
      setProblem({ field: check.field, message: check.message });
      return;
    }
    working.current = true;
    setBusy(true);
    setProblem(null);
    try {
      onSent(await outreachApi.markSent(view.id, check.body));
    } catch (e) {
      const status = e instanceof ApiClientError ? e.status : 0;
      const field = e instanceof ApiClientError && e.fields.sent_on ? "sent_on" : e instanceof ApiClientError && e.fields.follow_up_on ? "follow_up_on" : "form";
      setProblem({ field, message: e instanceof Error && e.message ? e.message : "That did not work. Nothing was marked. Please try again." });
      // A hold, a second mark or a newer state under your feet: show what is really there.
      if (status === 403 || status === 404 || status === 409) onStale();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm leading-[1.55] text-ink">You send the message yourself, from your own mailbox or on LinkedIn. Then record here that you did.</p>

      <div className="flex flex-col gap-1.5">
        <SegmentedControl<OutreachChannel | "">
          legend="Where did you send it?"
          showLegend
          name={`${uid}-channel`}
          value={channel}
          onChange={(v) => {
            setChosen(v);
            setProblem(null);
          }}
          options={CHANNEL_OPTIONS}
        />
        {suggested ? <p className="m-0 text-[13px] leading-snug text-ink-muted">Chosen because you copied it for {channelWords(suggested)} last. Change it if you sent it another way.</p> : null}
        {problem?.field === "channel" ? (
          <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
            {problem.message}
          </p>
        ) : null}
      </div>

      {/* Two columns from 640 px: the date you sent it, and the follow-up reminder. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={dateId} className={FIELD_LABEL}>
            Date you sent it
          </label>
          <input
            id={dateId}
            type="date"
            value={sentOn}
            min={bounds.min}
            max={bounds.max}
            onChange={(e) => {
              setSentOn(e.target.value);
              setProblem(null);
            }}
            aria-describedby={dateNoteId}
            aria-invalid={problem?.field === "sent_on" || undefined}
            className={INPUT}
          />
          <p id={dateNoteId} className={problem?.field === "sent_on" ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "m-0 text-[13px] leading-snug text-ink-muted"} role={problem?.field === "sent_on" ? "alert" : undefined}>
            {problem?.field === "sent_on" ? problem.message : "Today, unless you sent it earlier."}
          </p>
        </div>
        <FollowUpPicker
          today={today}
          choice={followUp}
          date={followUpDate}
          onChoice={(c) => {
            setFollowUp(c);
            setProblem((p) => (p?.field === "follow_up_on" ? null : p));
          }}
          onDate={(d) => {
            setFollowUpDate(d);
            setProblem((p) => (p?.field === "follow_up_on" ? null : p));
          }}
          error={problem?.field === "follow_up_on" ? problem.message : null}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="pri" loading={busy} aria-disabled={channel === "" || undefined} aria-describedby={channel === "" ? whyOffId : undefined} onClick={channel === "" ? undefined : () => void submit()}>
            <Check aria-hidden className="size-4" />
            Mark as sent
          </Btn>
          {channel === "" ? (
            <p id={whyOffId} className="m-0 text-[13px] leading-snug text-ink-muted">
              Choose email or LinkedIn first.
            </p>
          ) : null}
        </div>
        {problem?.field === "form" ? (
          <Banner tone="danger" title="Nothing was marked">
            {problem.message}
          </Banner>
        ) : null}
        <p className="m-0 text-[13px] leading-snug text-ink-muted">{OUTREACH_NOTHING_SENT_NOTE}</p>
      </div>
    </div>
  );
}

/**
 * The calm block after a draft is marked as sent: "Marked as sent on 12 Dec 2026 by email", who marked it (without a name), the outcome selector, the follow-up
 * date with its control (phase B) and any hold or suppression placed afterwards. Changing the outcome or the date saves at once. A person who may only read
 * sees the outcome and the date as words.
 */
function SentBlock({ message, onSaved, focusOnMount }: { message: OutreachMessageView; onSaved: (m: OutreachMessageView) => void; focusOnMount: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);

  return (
    <div ref={ref} tabIndex={-1} className="flex flex-col gap-3.5 outline-none">
      <div className="flex items-start gap-2.5 rounded-2xl bg-surface-sunken px-4 py-3">
        <CircleCheck aria-hidden className="mt-0.5 size-[18px] shrink-0 text-success" strokeWidth={1.9} />
        <div className="min-w-0">
          <p role="status" className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-snug font-semibold text-ink">
            {sentLine(message)}
            {isFollowUp(message) ? <FollowUpTag /> : null}
          </p>
          <p className="m-0 mt-0.5 text-[13px] leading-snug text-ink-muted">
            {markedByWords(message)} {OUTREACH_NOTHING_SENT_NOTE}
          </p>
        </div>
      </div>

      {message.campaign ? <CampaignLine campaign={message.campaign} className="text-sm leading-snug text-ink" /> : null}

      {message.company_note ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <NoteChip note={message.company_note} />
          <span className="text-[13px] leading-snug text-ink-muted">Added after you marked it as sent. You can still record an outcome.</span>
        </div>
      ) : null}

      {/* The outcome, and the follow-up date beside it (phase B). */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>Outcome</span>
          {message.can_update ? (
            <OutcomeSelect message={message} onSaved={onSaved} label={`Outcome for ${message.company_name}`} />
          ) : (
            <div className="flex flex-col items-start gap-1.5">
              <OutcomeChip outcome={message.outcome} source={message.outcome_source} />
              <p className="m-0 text-[13px] leading-snug text-ink-muted">Only a reviewer or admin can change the outcome.</p>
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>Follow-up</span>
          <FollowUpField message={message} onSaved={onSaved} notes />
        </div>
      </div>

      {/* CR-015 phase D: a first message says where its follow-up stands (a follow-up carries only the tag above). */}
      {!isFollowUp(message) && followUpBlockModel(message) ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>Follow-up message</span>
          <FollowUpDraftBlock message={message} onSaved={onSaved} />
        </div>
      ) : null}

      <Link href="/outreach" className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-link underline underline-offset-[3px]">
        See all sent messages
      </Link>
    </div>
  );
}

/**
 * The Outreach card of the approval view (CR-015 phase A). What it shows follows `outreachPanelMode`: Mark as sent for an exported draft the person may
 * mark, the server's sentence when a hold, a suppression or a client record stops it, the calm "Marked as sent" block with the outcome selector once it is
 * marked, and read-only words for a person who may not mark. Nothing here sends a message. Other drafts show no card.
 */
export function OutreachCard({
  view,
  roles,
  lastCopied,
  onChanged,
  onStale,
}: {
  view: DraftView;
  roles: readonly string[];
  /** The channel the person last copied this draft for in this visit, when known. It pre-ticks the channel; a fresh page load knows nothing. */
  lastCopied: OutreachChannel | null;
  /** The message changed (it was just marked, or its outcome changed): the page keeps it in the draft's `outreach`. */
  onChanged: (message: OutreachMessageView) => void;
  /** The server refused (a hold, a second mark): the page reads the draft again. */
  onStale: () => void;
}) {
  const mode = outreachPanelMode(view, roles);
  const [justMarked, setJustMarked] = useState(false);
  if (mode === "none") return null;
  const sent = view.outreach?.sent ?? null;

  return (
    <BentoCard title="Outreach" description={mode === "sent" ? undefined : "Record what you did after you copied or exported this draft."} bodyClassName="gap-3.5">
      {mode === "form" ? (
        <MarkSentForm
          view={view}
          lastCopied={lastCopied}
          onSent={(m) => {
            setJustMarked(true);
            onChanged(m);
          }}
          onStale={onStale}
        />
      ) : null}
      {mode === "blocked" ? (
        <Banner tone="warn" title="This draft can't be marked as sent">
          {view.outreach?.blocked_reason}
        </Banner>
      ) : null}
      {mode === "viewer" ? <p className="m-0 text-sm leading-[1.55] text-ink-muted">{MARK_SENT_VIEWER_TEXT}</p> : null}
      {mode === "sent" && sent ? <SentBlock message={sent} onSaved={onChanged} focusOnMount={justMarked} /> : null}
    </BentoCard>
  );
}
