"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, Crosshair, Pencil, TriangleAlert, User } from "lucide-react";
import type { IcpVersion } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { NICHE_HELP, NICHE_SPECIFIC_HINT, buildNicheSave, initialNicheChoice, nicheOptions, type NicheChoice } from "@/lib/ui/niche";
import { Pill, PillButton } from "@/components/ui/Pill";
import { FieldError, TextField } from "@/components/ui/Field";
import { Notice, PrimaryButton, TipChip } from "./parts";

const OWN = "__own__";

const RADIO_ROW =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-control bg-surface px-3.5 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] has-[:checked]:bg-surface-sunken has-[:checked]:shadow-[inset_0_0_0_2px_var(--p-brand)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-link";

/**
 * The required "Choose your niche" step on the ICP page. Exactly one niche per ICP version: pick one of the customer industries the ICP already
 * has, or type a more specific niche. What is picked or typed is From you. Saving posts the whole ICP unchanged plus the niche (a new version).
 * Board: a card with the title, the green "Chosen" (or amber "Required") chip, the help text, and on the right the niche, "From you" and "Change".
 */
export function NicheCard({ version, canEdit, onSaved }: { version: IcpVersion; canEdit: boolean; onSaved: (saved: IcpVersion) => void }) {
  const id = useId();
  const niche = version.criteria.niche;
  const options = nicheOptions(version.criteria.industries);
  const [editing, setEditing] = useState(!niche);
  const [pick, setPick] = useState<string>(() => {
    const c = initialNicheChoice(version);
    return c ? (c.kind === "pick" ? c.value : OWN) : "";
  });
  const [own, setOwn] = useState(() => {
    const c = initialNicheChoice(version);
    return c?.kind === "own" ? c.text : "";
  });
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const changeRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLFieldSetElement>(null);
  const focusAfterSave = useRef(false);

  // A new version arrived (saved here or elsewhere): show it, and put focus on the Change button after our own save.
  useEffect(() => {
    // Follow the saved value of the version that is shown.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEditing(!version.criteria.niche);
  }, [version.version, version.criteria.niche]);

  // After our own save the picker closes and the Change button appears: focus it once it is on the page (the effect above only asks for the picker to close,
  // so this runs after that render, not on a guess of when the next frame comes).
  useEffect(() => {
    if (!editing && focusAfterSave.current && version.criteria.niche) {
      focusAfterSave.current = false;
      changeRef.current?.focus();
    }
  }, [editing, version.criteria.niche]);

  function startEditing() {
    setEditing(true);
    setError(undefined);
    requestAnimationFrame(() => firstRef.current?.querySelector<HTMLElement>("input")?.focus());
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const choice: NicheChoice | null = pick === "" ? null : pick === OWN ? { kind: "own", text: own } : { kind: "pick", value: pick };
    const built = buildNicheSave(version, choice);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      focusAfterSave.current = true;
      const next = await api.saveIcp(built.input);
      setSaved(`Niche saved: ${built.input.criteria.niche}. This is version ${next.version}.`);
      onSaved(next);
    } catch (err) {
      focusAfterSave.current = false;
      setError(err instanceof Error ? err.message : "We could not save your niche. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const showValue = !!niche && !editing;
  return (
    <section aria-labelledby={`${id}-h`} className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6">
      <div className={showValue ? "flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-6" : "flex flex-col gap-3"}>
        <div className="min-w-0 space-y-2 md:max-w-[46rem]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <Crosshair aria-hidden className="size-5 shrink-0 text-link" />
            <h3 id={`${id}-h`} className="m-0 text-card-title font-medium">
              Choose your niche
            </h3>
            {niche ? (
              <Pill tone="success" icon={CircleCheck}>
                Chosen
              </Pill>
            ) : (
              <Pill tone="warning" icon={TriangleAlert}>
                Required
              </Pill>
            )}
          </div>
          <p className="m-0 text-[13.5px] leading-normal text-ink-muted">{NICHE_HELP}</p>
        </div>
        {showValue ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:shrink-0">
            <p className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-base break-words">
              <b className="font-semibold">{niche}</b>
              <TipChip tone="info" icon={User} label="From you" description="You typed or supplied this. It has not been checked against your website." />
            </p>
            {canEdit ? (
              <PillButton ref={changeRef} variant="sunken" icon={Pencil} onClick={startEditing}>
                Change<span className="sr-only"> niche</span>
              </PillButton>
            ) : null}
          </div>
        ) : null}
      </div>
      {/* Always on the page, empty until a save finishes, so it is announced. */}
      <p role="status" aria-live="polite" className="sr-only">
        {saved}
      </p>

      {showValue ? null : !canEdit ? (
        <Notice tone="warn" title="No niche chosen yet">
          Ask an admin to choose one. Offers and company search need it.
        </Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="flex max-w-[46rem] flex-col gap-4">
          <fieldset ref={firstRef} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-describedby={error ? `${id}-err` : undefined}>
            <legend className="mb-1.5 p-0 text-[13px] font-semibold text-ink">Pick one niche</legend>
            {options.map((o) => (
              <label key={o} className={RADIO_ROW}>
                <input type="radio" name={`${id}-niche`} value={o} checked={pick === o} onChange={() => setPick(o)} className="size-4 accent-brand" />
                <span className="break-words">{o}</span>
              </label>
            ))}
            <label className={RADIO_ROW}>
              <input type="radio" name={`${id}-niche`} value={OWN} checked={pick === OWN} onChange={() => setPick(OWN)} className="size-4 accent-brand" />
              <span>Type my own, more specific niche</span>
            </label>
          </fieldset>
          {pick === OWN ? (
            <TextField
              label="Your niche"
              hint={`For example “cosmetic dentistry clinics”. 2 to 100 characters. It is marked From you. ${NICHE_SPECIFIC_HINT}`}
              value={own}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => setOwn(e.target.value)}
            />
          ) : null}
          <FieldError id={`${id}-err`} message={error} />
          <div className="flex flex-wrap gap-2.5">
            <PrimaryButton type="submit" loading={busy}>
              Save niche
            </PrimaryButton>
            {niche ? (
              <PillButton variant="sunken" disabled={busy} onClick={() => setEditing(false)}>
                Cancel
              </PillButton>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}
