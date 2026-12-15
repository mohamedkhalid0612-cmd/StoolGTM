"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE, type OutreachMessageView } from "@/lib/contracts/outreach";
import { outreachApi } from "@/lib/ui/api-cr015";
import { localToday, viewerTimeZone } from "@/lib/ui/date-range";
import {
  checkFollowUpDate,
  FOLLOW_UP_REMINDER_NOTE,
  FOLLOW_UP_VIEWER_TEXT,
  followUpBounds,
  followUpChoices,
  followUpEditChoices,
  followUpMode,
  followUpQuickPicks,
  followUpText,
  type FollowUpChoice,
} from "@/lib/ui/outreach";
import { Btn } from "@/components/companies/Btn";
import { PillSelect } from "@/components/ui/Pill";
import { DueChip } from "./parts";

/**
 * The follow-up date of a sent message (CR-015 phase B, kickoff decision 7). A reminder only: nothing is sent, the date shows in the bell and on the Outreach
 * page when it arrives and the message has no outcome yet.
 *
 *   FollowUpDate     the date as text ("14 Dec 2026") and the Due chip, or a dash that is read out as "No follow-up date"
 *   FollowUpControl  change it later (Reviewer and Admin): quick picks, a date of your own, Clear. Saves at once, like the outcome select
 *   FollowUpField    the two together, following `followUpMode`: a control while the date can change, the words alone for a Researcher, and
 *                    no control at all while a reply, a meeting or a bounce stands (the server clears the date and refuses a new one)
 *   FollowUpPicker   the choice inside the Mark as sent form (No reminder, In 3 days, In 5 days, In 7 days, Pick a date)
 */

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const INPUT_AUTO = "block min-h-11 rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const FIELD_LABEL = "text-[13px] font-semibold text-ink";
const SAVED_SHOWN_MS = 4000;

/**
 * "14 Dec 2026", or, when there is none, a plain dash that is read out as "No follow-up date" (or the words in `emptyText`, where there is room for them).
 * The Due chip follows the server's own `follow_up_due`.
 */
export function FollowUpDate({ message, emptyText }: { message: Pick<OutreachMessageView, "follow_up_on" | "follow_up_due">; emptyText?: string }) {
  const text = followUpText(message);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {text ? (
        <time dateTime={message.follow_up_on ?? undefined} className="tabular-nums">
          {text}
        </time>
      ) : emptyText ? (
        <span className="text-ink-muted">{emptyText}</span>
      ) : (
        <span className="text-ink-muted">
          <span aria-hidden>—</span>
          <span className="sr-only">No follow-up date</span>
        </span>
      )}
      {message.follow_up_due ? <DueChip /> : null}
    </span>
  );
}

/**
 * Change the follow-up date of a message that can be changed. A native select (quick picks, a date of your own) and, while there is a date, a Clear button.
 * Choosing a quick pick or Clear saves at once; "Pick a date" opens a date box (today to a year ahead) with Save date. Like the outcome select the control shows
 * "Saving…" until the server answers, then "Saved" for a few seconds; a refusal shows the server's plain sentence and leaves the date as it was. The live
 * region is always in the page, so a screen reader hears the change.
 */
export function FollowUpControl({ message, onSaved }: { message: Pick<OutreachMessageView, "id" | "company_name" | "follow_up_on">; onSaved: (saved: OutreachMessageView) => void }) {
  const uid = useId();
  const dateId = `${uid}-date`;
  const whyId = `${uid}-why`;
  const errorId = `${uid}-error`;
  const today = localToday(viewerTimeZone());
  const bounds = followUpBounds(today);
  const [picking, setPicking] = useState(false);
  const [custom, setCustom] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  /** Clear, Save date and Cancel go away when they are used: the keyboard goes back to the select, so it never falls to the top of the page. */
  const focusSelect = () => root.current?.querySelector("select")?.focus();

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), SAVED_SHOWN_MS);
    return () => clearTimeout(t);
  }, [saved]);

  async function save(date: string | null) {
    if (busy.current) return;
    if (date === message.follow_up_on) {
      // Already what is stored: nothing to write, nothing to audit.
      focusSelect();
      setPicking(false);
      setSaved(true);
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    setFieldError(null);
    setSaved(false);
    try {
      const answer = await outreachApi.setFollowUp(message.id, date);
      focusSelect();
      onSaved(answer);
      setPicking(false);
      setCustom("");
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The follow-up date could not be saved. Nothing was changed. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function choose(value: string) {
    if (value === "") return;
    setError(null);
    setSaved(false);
    if (value === "date") {
      setPicking(true);
      return;
    }
    const pick = followUpQuickPicks(today).find((p) => p.value === value);
    if (pick) {
      setPicking(false);
      void save(pick.date);
    }
  }

  function saveCustom() {
    if (custom === "" || busy.current) return;
    const check = checkFollowUpDate(custom, today);
    if (!check.ok) {
      setFieldError(check.message);
      return;
    }
    void save(check.date);
  }

  const status = pending ? "Saving…" : saved ? "Saved" : "";
  const emptyDate = custom === "";

  return (
    <div ref={root} className="flex min-w-0 flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <PillSelect label={`Follow-up date for ${message.company_name}`} value="" onChange={choose} options={followUpEditChoices(today, message.follow_up_on !== null)} />
        {message.follow_up_on !== null ? (
          <Btn size="sm" variant="ghost" aria-label={`Clear the follow-up date for ${message.company_name}`} onClick={() => void save(null)}>
            Clear
          </Btn>
        ) : null}
      </div>

      {picking ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            saveCustom();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={dateId} className={FIELD_LABEL}>
              {`Follow-up date for ${message.company_name}`}
            </label>
            <input
              id={dateId}
              type="date"
              value={custom}
              min={bounds.min}
              max={bounds.max}
              onChange={(e) => {
                setCustom(e.target.value);
                setFieldError(null);
              }}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? errorId : emptyDate ? whyId : undefined}
              className={INPUT_AUTO}
            />
          </div>
          <Btn type="submit" variant="pri" size="sm" loading={pending} aria-disabled={emptyDate || undefined} aria-describedby={emptyDate ? whyId : undefined}>
            Save date
          </Btn>
          <Btn
            size="sm"
            variant="ghost"
            onClick={() => {
              focusSelect();
              setPicking(false);
              setCustom("");
              setFieldError(null);
            }}
          >
            Cancel
          </Btn>
          {emptyDate ? (
            <p id={whyId} className="m-0 basis-full text-[13px] leading-snug text-ink-muted">
              Choose a date first. It can be today or up to a year ahead.
            </p>
          ) : null}
          {fieldError ? (
            <p id={errorId} role="alert" className="m-0 basis-full text-[13px] leading-snug font-semibold text-danger">
              {fieldError}
            </p>
          ) : null}
        </form>
      ) : null}

      {/* Always in the page, so a screen reader hears the change; out of sight while there is nothing to say. */}
      <p role="status" aria-live="polite" className={status ? `m-0 inline-flex items-center gap-1 text-[13px] leading-snug font-semibold ${saved && !pending ? "text-success" : "text-ink-muted"}` : "sr-only"}>
        {saved && !pending ? <Check aria-hidden className="size-3.5" strokeWidth={2.4} /> : null}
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

/**
 * The follow-up of one message: its date, and the control that goes with what the person may do (`followUpMode`).
 * `notes` adds the plain sentence for the two cases without a control (the approval view has room for it; table rows stay quiet).
 */
export function FollowUpField({ message, onSaved, notes = false }: { message: OutreachMessageView; onSaved: (saved: OutreachMessageView) => void; notes?: boolean }) {
  const mode = followUpMode(message);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <FollowUpDate message={message} emptyText={notes ? "No follow-up date" : undefined} />
      {mode === "edit" ? <FollowUpControl message={message} onSaved={onSaved} /> : null}
      {notes && mode === "ended" ? <p className="m-0 text-[13px] leading-snug text-ink-muted">{OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE}</p> : null}
      {notes && mode === "read" ? <p className="m-0 text-[13px] leading-snug text-ink-muted">{FOLLOW_UP_VIEWER_TEXT}</p> : null}
    </div>
  );
}

/**
 * The reminder choice of the Mark as sent form: No reminder (the default), In 3 days, In 5 days, In 7 days (each with its date, counted from today) and
 * Pick a date (a date box, today to a year ahead). The form owns the state and checks it with `checkMarkSent`; a refusal comes back as `error`.
 */
export function FollowUpPicker({
  today,
  choice,
  date,
  onChoice,
  onDate,
  error,
}: {
  today: string;
  choice: FollowUpChoice;
  date: string;
  onChoice: (c: FollowUpChoice) => void;
  onDate: (d: string) => void;
  error: string | null;
}) {
  const uid = useId();
  const selectId = `${uid}-choice`;
  const dateId = `${uid}-date`;
  const noteId = `${uid}-note`;
  const bounds = followUpBounds(today);
  const choices = followUpChoices(today);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={selectId} className={FIELD_LABEL}>
        Follow-up reminder
      </label>
      <select id={selectId} value={choice} onChange={(e) => onChoice(e.target.value as FollowUpChoice)} aria-describedby={noteId} className={INPUT}>
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
      {choice === "date" ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={dateId} className={FIELD_LABEL}>
            Follow-up date
          </label>
          <input
            id={dateId}
            type="date"
            value={date}
            min={bounds.min}
            max={bounds.max}
            onChange={(e) => onDate(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={noteId}
            className={INPUT}
          />
        </div>
      ) : null}
      <p id={noteId} role={error ? "alert" : undefined} className={error ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "m-0 text-[13px] leading-snug text-ink-muted"}>
        {error ?? FOLLOW_UP_REMINDER_NOTE}
      </p>
    </div>
  );
}
