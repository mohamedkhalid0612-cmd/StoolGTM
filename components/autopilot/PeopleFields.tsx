"use client";

import { useId, useState } from "react";
import {
  answerReason,
  BOOKING_LINK_HELP,
  BOOKING_LINK_LABEL,
  BOOKING_LINK_REMOVE_LABEL,
  bookingLinkProblem,
  changePeople,
  changePeopleSwitch,
  PEOPLE_SWITCHES,
  savedLinkWords,
  type AutopilotFormErrors,
  type AutopilotPeopleForm,
  type PeopleSwitch,
} from "@/lib/ui/autopilot";
import { Btn } from "@/components/companies/Btn";
import { FIELD_LABEL, INPUT, NOTE } from "@/components/linkedin/parts";

/**
 * One of the three people and reply switches (CR-018 phases F2 to F4): the label, one plain sentence of what it does and never does, and, when it cannot be switched on yet, the reason in
 * words. A switch that cannot be turned on stays in view and is switched off with its reason next to it (never hidden). It is part of the form: the change is saved with "Save settings".
 */
export function ChoiceSwitch({
  def,
  checked,
  disabled,
  reason,
  error,
  onChange,
}: {
  def: PeopleSwitch;
  checked: boolean;
  disabled: boolean;
  /** Why it cannot be switched on yet, or null. */
  reason: string | null;
  error?: string;
  onChange: (next: boolean) => void;
}) {
  const uid = useId();
  const blocked = reason !== null && !checked;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${uid}-box`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-[:disabled]:cursor-default">
        <input
          id={`${uid}-box`}
          type="checkbox"
          role="switch"
          className="mt-0.5 size-5 shrink-0 accent-brand"
          checked={checked}
          disabled={disabled || blocked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${uid}-text${blocked ? ` ${uid}-why` : ""}`}
        />
        <span className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-ink">
            {def.label} is {checked ? "on" : "off"}
          </span>
          <span id={`${uid}-text`} className={NOTE}>
            {def.text}
          </span>
        </span>
      </label>
      {blocked ? (
        <p id={`${uid}-why`} className={`${NOTE} pl-3.5`}>
          {reason}
        </p>
      ) : null}
      <p role="alert" className={error ? "m-0 pl-3.5 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
        {error ?? ""}
      </p>
    </div>
  );
}

/**
 * The booking link box: the label, the contract's sentence about what a link must look like, the box, a Remove button and the link that is saved. The browser checks the link with the same
 * function the server uses and shows the contract's own sentence when it is refused: when the person leaves the box, and again when they save. Remove empties the box; the change is saved
 * with "Save settings". The link is the Admin's own page, not personal data.
 */
export function BookingLinkField({ value, error, disabled, savedLink, onChange }: { value: string; error?: string; disabled: boolean; savedLink: string | null; onChange: (next: string) => void }) {
  const uid = useId();
  const [touched, setTouched] = useState(false);
  const shown = error ?? (touched ? bookingLinkProblem(value) : null);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${uid}-link`} className={FIELD_LABEL}>
        {BOOKING_LINK_LABEL}
      </label>
      <p id={`${uid}-help`} className={NOTE}>
        {BOOKING_LINK_HELP}
      </p>
      <div className="flex flex-wrap items-start gap-2">
        <input
          id={`${uid}-link`}
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          className={`${INPUT} min-w-0 flex-1 basis-64`}
          value={value}
          disabled={disabled}
          aria-invalid={shown ? true : undefined}
          aria-describedby={`${uid}-help ${uid}-saved ${uid}-error`}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setTouched(true)}
        />
        <Btn variant="ghost" disabled={disabled || value === ""} onClick={() => onChange("")} aria-label="Remove the booking link">
          {BOOKING_LINK_REMOVE_LABEL}
        </Btn>
      </div>
      <p id={`${uid}-error`} role="alert" className={shown ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
        {shown ?? ""}
      </p>
      <p id={`${uid}-saved`} className={NOTE}>
        {savedLink ? savedLinkWords(savedLink) : "No booking link is saved."}
      </p>
    </div>
  );
}

/**
 * The people and replies part of the settings form: a short line, the three switches (Find people on LinkedIn, Read replies, Answer replies) and the booking link. Answer replies is
 * switched off, with its reason in words, until Read replies is on and there is a link in the box. Pure markup (no request), so every state is tested without a browser.
 */
export function PeopleFields({
  people,
  errors,
  disabled,
  savedLink,
  onChange,
}: {
  people: AutopilotPeopleForm;
  errors: AutopilotFormErrors;
  disabled: boolean;
  /** The link the server holds (already in its stored form), or null. */
  savedLink: string | null;
  onChange: (next: AutopilotPeopleForm) => void;
}) {
  const reason = answerReason(people);
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">People and replies</legend>
      <p className={NOTE}>Each switch works on its own and starts off. The short notice under the Autopilot switch says what they change.</p>
      <div className="flex flex-col gap-3">
        {PEOPLE_SWITCHES.map((def) => (
          <ChoiceSwitch
            key={def.key}
            def={def}
            checked={people[def.key]}
            disabled={disabled}
            reason={def.key === "answer_replies" ? reason : null}
            error={errors[def.key]}
            onChange={(next) => onChange(changePeopleSwitch(people, def.key, next))}
          />
        ))}
      </div>
      <BookingLinkField value={people.booking_link} error={errors.booking_link} disabled={disabled} savedLink={savedLink} onChange={(next) => onChange(changePeople(people, { booking_link: next }))} />
    </fieldset>
  );
}
