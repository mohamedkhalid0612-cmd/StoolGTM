"use client";

import { useId } from "react";
import { Check } from "lucide-react";
import type { IcpSignal } from "@/lib/contracts/icp";
import { SIGNAL_CHOICES } from "@/lib/ui/discovery";
import { cx } from "@/lib/ui/cx";

/**
 * Optional "Buying signals to look for" for ONE search (Find companies board, choice P1 wording). Expansion and Hiring are pill toggles with a tick when
 * chosen; each is still a real checkbox, so keyboards and screen readers get the same control as before. None is fine. Choosing them changes neither the
 * ICP nor the offers. `idPrefix` keeps the ids apart when the picker is on the page more than once (the card and the "Find companies again" dialog).
 */
export function SignalPicker({ idPrefix, value, onChange, disabled }: { idPrefix: string; value: IcpSignal[]; onChange: (next: IcpSignal[]) => void; disabled?: boolean }) {
  const auto = useId();
  const base = idPrefix || auto;
  const hintId = `${base}-hint`;
  return (
    <fieldset id={base} aria-describedby={hintId} disabled={disabled} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-0.5 p-0 text-sm font-semibold text-ink">Buying signals to look for (optional)</legend>
      <p id={hintId} className="m-0 text-xs leading-snug text-pretty text-ink-muted">
        Companies that show these signs are ranked higher. Choosing none is fine.
      </p>
      <div className="flex flex-wrap gap-2">
        {SIGNAL_CHOICES.map((o) => {
          const checked = value.includes(o.value);
          return (
            <label
              key={o.value}
              htmlFor={`${base}-${o.value}`}
              className={cx(
                "relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium transition-colors",
                "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus has-disabled:cursor-not-allowed has-disabled:opacity-45",
                checked ? "bg-brand text-on-brand" : "bg-surface text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] hover:bg-surface-sunken",
              )}
            >
              <input
                id={`${base}-${o.value}`}
                type="checkbox"
                className="sr-only"
                checked={checked}
                onChange={() => onChange(checked ? value.filter((v) => v !== o.value) : [...value, o.value])}
              />
              <span
                aria-hidden
                className={cx(
                  "inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px]",
                  checked ? "bg-accent text-on-accent" : "shadow-[inset_0_0_0_1.5px_var(--p-line-strong)]",
                )}
              >
                {checked ? <Check className="size-3" strokeWidth={3} /> : null}
              </span>
              {o.label}
            </label>
          );
        })}
      </div>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12.5px] text-ink-muted">
        {SIGNAL_CHOICES.map((o) => (
          <li key={o.value}>
            <b className="font-semibold text-ink">{o.label}</b> {o.description}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
