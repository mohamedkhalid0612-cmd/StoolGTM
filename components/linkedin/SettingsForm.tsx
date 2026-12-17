"use client";

import { useId, useMemo, useState } from "react";
import { Check } from "lucide-react";
import type { LinkedinSettingsView } from "@/lib/contracts/linkedin";
import { ApiClientError } from "@/lib/ui/api";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import {
  checkSettingsForm,
  formChanged,
  formFromSettings,
  LIMIT_FIELDS,
  serverFieldErrors,
  SETTINGS_VIEW_ONLY_NOTE,
  WAIT_FIELDS,
  type SettingsErrors,
  type SettingsFieldKey,
  type SettingsForm,
} from "@/lib/ui/linkedin";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { FIELD_LABEL, INPUT, NOTE } from "./parts";

/** The time zones this browser knows, for the suggestions under the time zone box (typing any other zone is allowed and checked). */
function knownTimeZones(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    return supported ? supported("timeZone") : [];
  } catch {
    return [];
  }
}

/** One number box: a label, the box, the ceiling next to it in words, and the sentence that explains a refusal. A text box with a numeric keyboard, so "40" and "04" are read the same way. */
export function NumberField({
  id,
  label,
  hint,
  min,
  max,
  value,
  error,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  min: number;
  max: number;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} max-w-40 tabular-nums`}
      />
      <p id={hintId} className={NOTE}>
        {min > 0 ? `Lowest allowed: ${min}. ` : null}
        <b className="font-semibold text-ink">Highest allowed: {max}.</b> {hint}
      </p>
      <p id={errorId} role="alert" className={error ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
        {error ?? ""}
      </p>
    </div>
  );
}

/**
 * The fields of the settings form, with no request in it: the switch, the seven limits (each with its ceiling next to it), the sending window and the two waiting times. `disabled` is
 * what a person who may not change settings sees (a Reviewer or Researcher reads the same boxes). Pure markup, so every state is tested without a browser.
 */
export function SettingsFields({
  form,
  errors,
  disabled,
  zones,
  onChange,
}: {
  form: SettingsForm;
  errors: SettingsErrors;
  disabled: boolean;
  zones: readonly string[];
  onChange: (next: SettingsForm) => void;
}) {
  const uid = useId();
  const set = (patch: Partial<SettingsForm>) => onChange({ ...form, ...patch });
  const setNumber = (key: keyof SettingsForm["numbers"], v: string) => onChange({ ...form, numbers: { ...form.numbers, [key]: v } });
  const idOf = (k: SettingsFieldKey) => `${uid}-${k}`;
  const err = (k: SettingsFieldKey) => errors[k];
  const zoneList = `${uid}-zones`;
  return (
    <div className="flex flex-col gap-6">
      <label htmlFor={`${uid}-enabled`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-[:disabled]:cursor-default">
        <input id={`${uid}-enabled`} type="checkbox" role="switch" className="mt-0.5 size-5 shrink-0 accent-brand" checked={form.enabled} disabled={disabled} onChange={(e) => set({ enabled: e.target.checked })} aria-describedby={`${uid}-enabled-note`} />
        <span className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-ink">Use the LinkedIn companion</span>
          <span id={`${uid}-enabled-note`} className={NOTE}>
            When this is on, the companion on your computer can send the messages you approved and the connection requests you queued, one at a time, within the limits below. When it is off, which is how every organization starts, it does nothing.
          </span>
        </span>
      </label>

      <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">Limits</legend>
        <p className={NOTE}>These protect your own LinkedIn account. The highest number next to each box is the most this product allows. The server checks every number again.</p>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          {LIMIT_FIELDS.map((f) => (
            <NumberField key={f.key} id={idOf(f.key)} label={f.label} hint={f.hint} min={f.min} max={f.max} value={form.numbers[f.key]} error={err(f.key)} disabled={disabled} onChange={(v) => setNumber(f.key, v)} />
          ))}
        </div>
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">Sending window</legend>
        <p className={NOTE}>The companion works only inside this window, in the time zone you choose.</p>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={idOf("window_start")} className={FIELD_LABEL}>
              Starts at
            </label>
            <input id={idOf("window_start")} type="time" value={form.window_start} disabled={disabled} aria-invalid={err("window_start") ? true : undefined} aria-describedby={`${idOf("window_start")}-error`} onChange={(e) => set({ window_start: e.target.value })} className={`${INPUT} max-w-40 tabular-nums`} />
            <p id={`${idOf("window_start")}-error`} role="alert" className={err("window_start") ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
              {err("window_start") ?? ""}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={idOf("window_end")} className={FIELD_LABEL}>
              Ends at
            </label>
            <input id={idOf("window_end")} type="time" value={form.window_end} disabled={disabled} aria-invalid={err("window_end") ? true : undefined} aria-describedby={`${idOf("window_end")}-error`} onChange={(e) => set({ window_end: e.target.value })} className={`${INPUT} max-w-40 tabular-nums`} />
            <p id={`${idOf("window_end")}-error`} role="alert" className={err("window_end") ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
              {err("window_end") ?? ""}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={idOf("timezone")} className={FIELD_LABEL}>
              Time zone
            </label>
            <input
              id={idOf("timezone")}
              type="text"
              list={zoneList}
              autoComplete="off"
              spellCheck={false}
              value={form.timezone}
              disabled={disabled}
              aria-invalid={err("timezone") ? true : undefined}
              aria-describedby={`${idOf("timezone")}-hint ${idOf("timezone")}-error`}
              onChange={(e) => set({ timezone: e.target.value })}
              className={`${INPUT} max-w-sm`}
            />
            <datalist id={zoneList}>
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <p id={`${idOf("timezone")}-hint`} className={NOTE}>
              A time zone name like Europe/London. The days and hours of the limits count in this zone.
            </p>
            <p id={`${idOf("timezone")}-error`} role="alert" className={err("timezone") ? "m-0 text-[13px] leading-snug font-semibold text-danger" : "sr-only"}>
              {err("timezone") ?? ""}
            </p>
          </div>
        </div>
        <label htmlFor={`${uid}-weekdays`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-1 py-2 has-[:disabled]:cursor-default">
          <input id={`${uid}-weekdays`} type="checkbox" className="size-5 shrink-0 accent-brand" checked={form.weekdays_only} disabled={disabled} onChange={(e) => set({ weekdays_only: e.target.checked })} />
          <span className="text-sm font-medium text-ink">Weekdays only (Monday to Friday)</span>
        </label>
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="mb-2 p-0 text-[15px] font-semibold text-ink">Waiting days</legend>
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          {WAIT_FIELDS.map((f) => (
            <NumberField key={f.key} id={idOf(f.key)} label={f.label} hint={f.hint} min={f.min} max={f.max} value={form.numbers[f.key]} error={err(f.key)} disabled={disabled} onChange={(v) => setNumber(f.key, v)} />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/**
 * The settings card: the fields above with Save settings and Discard changes for an Admin. Saving is one PUT with every number checked first (the ceilings and the contract's own sentences);
 * a refusal from the server shows its own words and changes nothing on screen. A person who may not change settings sees the same boxes switched off and one sentence saying so.
 */
export function SettingsFormCard({ settings, canEdit, onSaved }: { settings: LinkedinSettingsView; canEdit: boolean; onSaved: (next: LinkedinSettingsView) => void }) {
  const [form, setForm] = useState<SettingsForm>(() => formFromSettings(settings));
  const [errors, setErrors] = useState<SettingsErrors>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const zones = useMemo(() => knownTimeZones(), []);
  const changed = formChanged(form, settings);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !canEdit) return;
    const check = checkSettingsForm(form);
    if (!check.ok) {
      setErrors(check.errors);
      setNotice({ tone: "danger", text: "Some settings are not valid. Check the boxes marked below." });
      return;
    }
    setErrors({});
    setNotice(null);
    setBusy(true);
    try {
      const next = await linkedinApi.saveSettings(check.input);
      onSaved(next);
      setForm(formFromSettings(next));
      setNotice({ tone: "ok", text: "Settings saved." });
    } catch (err) {
      if (err instanceof ApiClientError && Object.keys(err.fields).length > 0) setErrors(serverFieldErrors(err.fields));
      setNotice({ tone: "danger", text: err instanceof Error && err.message ? err.message : "The settings could not be saved. Nothing was changed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <BentoCard title="Settings" description="The switch, the limits and the sending window." bodyClassName="gap-5">
      {!canEdit ? (
        <Banner tone="info" title="View only">
          {SETTINGS_VIEW_ONLY_NOTE}
        </Banner>
      ) : null}
      <form onSubmit={save} noValidate className="flex flex-col gap-5" aria-busy={busy || undefined}>
        <SettingsFields
          form={form}
          errors={errors}
          disabled={!canEdit || busy}
          zones={zones}
          onChange={(next) => {
            setForm(next);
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
            <Btn variant="pri" type="submit" loading={busy} aria-disabled={!changed || undefined}>
              <Check aria-hidden className="size-4" />
              Save settings
            </Btn>
            {changed ? (
              <Btn
                variant="ghost"
                onClick={() => {
                  setForm(formFromSettings(settings));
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
    </BentoCard>
  );
}
