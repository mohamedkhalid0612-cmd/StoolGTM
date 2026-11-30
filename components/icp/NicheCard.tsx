"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Crosshair, Pencil } from "lucide-react";
import type { IcpVersion } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { NICHE_HELP, NICHE_SPECIFIC_HINT, buildNicheSave, initialNicheChoice, nicheOptions, type NicheChoice } from "@/lib/ui/niche";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FieldError, TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";

const OWN = "__own__";

/**
 * The required "Choose your niche" step on the Review page. Exactly one niche per ICP version: pick one of the customer industries the ICP already
 * has, or type a more specific niche. What is picked or typed is From you. Saving posts the whole ICP unchanged plus the niche (a new version).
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
    if (focusAfterSave.current && version.criteria.niche) {
      focusAfterSave.current = false;
      requestAnimationFrame(() => changeRef.current?.focus());
    }
  }, [version.version, version.criteria.niche]);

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

  return (
    <Card aria-labelledby={`${id}-h`} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Crosshair aria-hidden className="size-5 text-secondary" />
        <h3 id={`${id}-h`} className="text-lg">
          Choose your niche
        </h3>
        <span className="rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning">{niche ? "Chosen" : "Required"}</span>
      </div>
      <p className="text-sm text-muted-aa">{NICHE_HELP}</p>
      {/* Always on the page, empty until a save finishes, so it is announced. */}
      <p role="status" aria-live="polite" className="sr-only">
        {saved}
      </p>

      {niche && !editing ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 text-base break-words text-ink">
            <span className="font-semibold">{niche}</span>{" "}
            <span className="rounded-full border border-secondary/30 bg-secondary/10 px-2 py-0.5 text-xs font-medium text-secondary">From you</span>
          </p>
          {canEdit ? (
            <Button ref={changeRef} variant="secondary" onClick={startEditing}>
              <Pencil aria-hidden className="size-4" />
              Change<span className="sr-only"> niche</span>
            </Button>
          ) : null}
        </div>
      ) : !canEdit ? (
        <Alert tone="warning" title="No niche chosen yet">
          Ask an admin to choose one. Offers and company search need it.
        </Alert>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
          <fieldset ref={firstRef} className="space-y-2" aria-describedby={error ? `${id}-err` : undefined}>
            <legend className="text-sm font-medium text-ink">Pick one niche</legend>
            {options.map((o) => (
              <label key={o} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-line bg-card px-3 text-sm text-ink has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                <input type="radio" name={`${id}-niche`} value={o} checked={pick === o} onChange={() => setPick(o)} className="size-4 accent-primary" />
                <span className="break-words">{o}</span>
              </label>
            ))}
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-line bg-card px-3 text-sm text-ink has-[:checked]:border-primary has-[:checked]:bg-primary/5">
              <input type="radio" name={`${id}-niche`} value={OWN} checked={pick === OWN} onChange={() => setPick(OWN)} className="size-4 accent-primary" />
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
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={busy}>
              Save niche
            </Button>
            {niche ? (
              <Button variant="secondary" disabled={busy} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      )}
    </Card>
  );
}
