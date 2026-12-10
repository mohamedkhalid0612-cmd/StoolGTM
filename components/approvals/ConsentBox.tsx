"use client";

import { useId } from "react";
import { CircleCheck } from "lucide-react";
import { DRAFT_CONSENT_TEXT } from "@/lib/contracts/draft";

/**
 * The consent box for a company in Germany (F5, AC28). The words are the server's `DRAFT_CONSENT_TEXT`. Approve stays off until the box is ticked, and the
 * approve request then carries `consent_confirmed: true`; the server refuses without it. A draft that was already approved shows the confirmation as
 * read-only text instead. `disabled` is for a viewer who may not decide (the box is shown but cannot be ticked).
 */
export function ConsentBox({ checked, onChange, disabled = false, confirmed = false }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; confirmed?: boolean }) {
  const helpId = useId();
  if (confirmed) {
    return (
      <div className="flex items-start gap-2.5 rounded-2xl bg-success-soft px-4 py-3 text-sm leading-snug text-success">
        <CircleCheck aria-hidden className="mt-0.5 size-[18px] shrink-0" />
        <p className="m-0">Prior consent was confirmed when this draft was approved: {DRAFT_CONSENT_TEXT}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-warning-soft px-4 py-2 text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-warning)_40%,transparent)]">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-sm leading-snug font-medium has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={helpId}
          className="mt-0.5 size-5 shrink-0 accent-[var(--p-brand)]"
        />
        <span>{DRAFT_CONSENT_TEXT}</span>
      </label>
      <p id={helpId} className="m-0 pb-1 text-[13px] leading-snug text-ink-muted">
        This company is in Germany. Approve stays off until this box is ticked.
      </p>
    </div>
  );
}
