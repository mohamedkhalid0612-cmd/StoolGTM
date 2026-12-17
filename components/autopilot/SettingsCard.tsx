"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { AUTOPILOT_CONFIRMATION_PHRASE, AUTOPILOT_ON_WARNING, type AutopilotSettingsInput, type AutopilotSettingsView } from "@/lib/contracts/autopilot";
import { ApiClientError } from "@/lib/ui/api";
import { autopilotApi } from "@/lib/ui/api-autopilot";
import {
  AUTOPILOT_PEOPLE_WARNING,
  AUTOPILOT_VIEW_ONLY_NOTE,
  autopilotNumberFields,
  BAND_CHOICES,
  BAND_LEGEND,
  BAND_NOTE,
  checkAutopilotForm,
  formChanged,
  formFromSettings,
  inputFromSaved,
  peopleChanged,
  peopleFromSettings,
  serverFieldErrors,
  startSummaryLines,
  SWITCH_LABEL,
  type AutopilotForm,
  type AutopilotFormErrors,
  type AutopilotPeopleForm,
} from "@/lib/ui/autopilot";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { NumberField } from "@/components/linkedin/SettingsForm";
import { NOTE } from "@/components/linkedin/parts";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { PeopleFields } from "./PeopleFields";
import { PhraseDialog } from "./PhraseDialog";

/**
 * The Autopilot switch with its warning always in view. It shows what the server holds (`enabled`): clicking it never changes the picture by itself, because turning on goes through the
 * typed confirmation and turning off waits for the server's answer. The sentence under the label is the contract's warning.
 */
export function AutopilotSwitch({ enabled, disabled, onToggle }: { enabled: boolean; disabled: boolean; onToggle: (next: boolean) => void }) {
  const uid = useId();
  return (
    <label htmlFor={`${uid}-enabled`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-[:disabled]:cursor-default">
      <input id={`${uid}-enabled`} type="checkbox" role="switch" className="mt-0.5 size-5 shrink-0 accent-brand" checked={enabled} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} aria-describedby={`${uid}-enabled-note`} />
      <span className="flex flex-col gap-1">
        <span className="text-sm font-semibold text-ink">
          {SWITCH_LABEL} is {enabled ? "on" : "off"}
        </span>
        <span id={`${uid}-enabled-note`} className={NOTE}>
          {AUTOPILOT_ON_WARNING} {AUTOPILOT_PEOPLE_WARNING}
        </span>
      </span>
    </label>
  );
}

/**
 * The boxes of the settings form, with no request in it: the lowest reader score that may be released, and the three numbers (each with its ceiling next to it, from the view). `disabled` is
 * what a person who may not change settings sees (a Reviewer or Researcher reads the same boxes). Pure markup, so every state is tested without a browser.
 */
export function AutopilotFields({
  form,
  errors,
  disabled,
  ceilings,
  onChange,
  people,
  savedLink = null,
  onPeopleChange,
}: {
  form: AutopilotForm;
  errors: AutopilotFormErrors;
  disabled: boolean;
  ceilings: AutopilotSettingsView["ceilings"];
  onChange: (next: AutopilotForm) => void;
  /** CR-018 F2 to F4: the three people and reply switches and the booking link. Left out, the part is not drawn (a screen that does not know about them). */
  people?: AutopilotPeopleForm;
  /** The booking link the server holds, shown under the box. */
  savedLink?: string | null;
  onPeopleChange?: (next: AutopilotPeopleForm) => void;
}) {
  const uid = useId();
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0" aria-describedby={`${uid}-band-note`}>
        <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">{BAND_LEGEND}</legend>
        <p id={`${uid}-band-note`} className={NOTE}>
          {BAND_NOTE}
        </p>
        <div className="flex flex-col gap-2">
          {BAND_CHOICES.map((c) => (
            <label key={c.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-[:checked]:shadow-[inset_0_0_0_2px_var(--p-brand)] has-[:disabled]:cursor-default">
              <input type="radio" name={`${uid}-band`} value={c.value} className="mt-0.5 size-5 shrink-0 accent-brand" checked={form.min_band === c.value} disabled={disabled} onChange={() => onChange({ ...form, min_band: c.value })} />
              <span className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-ink">{c.label}</span>
                <span className={NOTE}>{c.description}</span>
              </span>
            </label>
          ))}
        </div>
        <p role="alert" className={errors.min_band ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
          {errors.min_band ?? ""}
        </p>
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">Daily numbers</legend>
        <p className={NOTE}>These keep Autopilot small while you watch it. The highest number next to each box is the most this product allows. The server checks every number again.</p>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          {autopilotNumberFields(ceilings, people?.read_replies === true).map((f) => (
            <NumberField key={f.key} id={`${uid}-${f.key}`} label={f.label} hint={f.hint} min={f.min} max={f.max} value={form[f.key]} error={errors[f.key]} disabled={disabled} onChange={(v) => onChange({ ...form, [f.key]: v })} />
          ))}
        </div>
      </fieldset>

      {people && onPeopleChange ? <PeopleFields people={people} errors={errors} disabled={disabled} savedLink={savedLink} onChange={onPeopleChange} /> : null}
    </div>
  );
}

/**
 * The settings card (Admin changes, everyone else reads): the switch, the lowest reader score and the daily numbers.
 *
 * - Turning Autopilot ON checks the boxes first, then opens the dialog that lists what will start and asks for the typed phrase. Only then is one PUT sent, with the phrase.
 * - Turning it OFF is one PUT with the saved numbers (numbers still being typed are not saved by it).
 * - Save settings is one PUT that keeps the switch where it is. A refusal from the server shows its own words and changes nothing on screen.
 */
export function SettingsCard({ settings, canEdit, onSaved }: { settings: AutopilotSettingsView; canEdit: boolean; onSaved: (next: AutopilotSettingsView) => void | Promise<void> }) {
  const [form, setForm] = useState<AutopilotForm>(() => formFromSettings(settings));
  const [people, setPeople] = useState<AutopilotPeopleForm>(() => peopleFromSettings(settings));
  const [errors, setErrors] = useState<AutopilotFormErrors>({});
  const [busy, setBusy] = useState<"save" | "switch" | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [pending, setPending] = useState<AutopilotSettingsInput | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const changed = formChanged(form, settings) || peopleChanged(people, settings);

  async function send(input: AutopilotSettingsInput, kind: "save" | "switch"): Promise<AutopilotSettingsView | null> {
    setBusy(kind);
    try {
      const next = await autopilotApi.saveSettings(input);
      await onSaved(next); // the page reads the status again before the box is free
      return next;
    } catch (err) {
      if (err instanceof ApiClientError && Object.keys(err.fields).length > 0) setErrors(serverFieldErrors(err.fields));
      const text = err instanceof Error && err.message ? err.message : "The settings could not be saved. Nothing was changed.";
      if (kind === "switch" && input.enabled && pending) setDialogError(text);
      else setNotice({ tone: "danger", text });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !canEdit || !changed) return;
    const check = checkAutopilotForm(form, settings.ceilings, settings.enabled, settings.enabled, undefined, people);
    if (!check.ok) {
      setErrors(check.errors);
      setNotice({ tone: "danger", text: "Some settings are not valid. Check the boxes marked below." });
      return;
    }
    setErrors({});
    setNotice(null);
    const next = await send(check.input, "save");
    if (next) {
      setForm(formFromSettings(next));
      setPeople(peopleFromSettings(next));
      setNotice({ tone: "ok", text: "Settings saved." });
    }
  }

  async function onToggle(wanted: boolean) {
    if (busy || !canEdit) return;
    setNotice(null);
    if (wanted) {
      // Check the boxes first, so the dialog lists numbers that are valid. The phrase is asked for in the dialog.
      const check = checkAutopilotForm(form, settings.ceilings, true, settings.enabled, undefined, people);
      if (!check.ok) {
        setErrors(check.errors);
        setNotice({ tone: "danger", text: "Some settings are not valid. Check the boxes marked below before you switch Autopilot on." });
        return;
      }
      setErrors({});
      setDialogError(null);
      setPending(check.input);
      return;
    }
    const next = await send(inputFromSaved(settings, false), "switch");
    if (next) setNotice({ tone: "ok", text: "Autopilot is off. Nothing runs by itself now." });
  }

  async function confirmOn() {
    if (busy || !pending) return;
    setDialogError(null);
    const next = await send({ ...pending, confirmation: AUTOPILOT_CONFIRMATION_PHRASE }, "switch");
    if (next) {
      setPending(null);
      setForm(formFromSettings(next));
      setPeople(peopleFromSettings(next));
      setNotice({ tone: "ok", text: "Autopilot is on. You can pause it at any time." });
    }
  }

  return (
    <BentoCard title="Settings" description="The switch, the lowest reader score, the daily numbers, and the people and replies switches." bodyClassName="gap-5">
      {!canEdit ? (
        <Banner tone="info" title="View only">
          {AUTOPILOT_VIEW_ONLY_NOTE}
        </Banner>
      ) : null}
      <AutopilotSwitch enabled={settings.enabled} disabled={!canEdit || busy !== null} onToggle={(next) => void onToggle(next)} />
      <form onSubmit={save} noValidate className="flex flex-col gap-5" aria-busy={busy === "save" || undefined}>
        <AutopilotFields
          form={form}
          errors={errors}
          disabled={!canEdit || busy !== null}
          ceilings={settings.ceilings}
          onChange={(next) => {
            setForm(next);
            setNotice(null);
          }}
          people={people}
          savedLink={settings.booking_link ?? null}
          onPeopleChange={(next) => {
            setPeople(next);
            setNotice(null);
          }}
        />
        {notice ? (
          <Banner tone={notice.tone} title={notice.tone === "ok" ? undefined : "Not saved"}>
            {notice.text}
          </Banner>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Btn variant="pri" type="submit" loading={busy === "save"} aria-disabled={!changed || undefined}>
              <Check aria-hidden className="size-4" />
              Save settings
            </Btn>
            {changed ? (
              <Btn
                variant="ghost"
                onClick={() => {
                  setForm(formFromSettings(settings));
                  setPeople(peopleFromSettings(settings));
                  setErrors({});
                  setNotice(null);
                }}
              >
                Discard changes
              </Btn>
            ) : (
              <span className={NOTE}>No changes yet.</span>
            )}
          </div>
        ) : null}
      </form>
      <PhraseDialog
        open={pending !== null}
        summary={pending ? startSummaryLines(pending) : []}
        busy={busy === "switch"}
        error={dialogError}
        onConfirm={() => void confirmOn()}
        onCancel={() => {
          setPending(null);
          setDialogError(null);
        }}
      />
    </BentoCard>
  );
}
