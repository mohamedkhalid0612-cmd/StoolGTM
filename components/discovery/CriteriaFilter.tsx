"use client";

import { Check } from "lucide-react";
import type { Candidate, DiscoveryRun } from "@/lib/contracts/discovery";
import { criterionCounts, type CriterionFilterKey } from "@/lib/ui/discovery";
import { visibleCriteria } from "@/lib/ui/discover-cr012";
import { PillButton } from "@/components/ui/Pill";

/**
 * Filter by your criteria, as pill toggles that keep "n of 22 match" (Find companies choice C1; the small bar of the old tiles is gone). View only: it never
 * removes a company. Each pill is a button with `aria-pressed`, a ticked box when on and the words "Industry 21 of 22 match", so the state is never colour
 * alone. "Buying signal" is hidden when the search had no signals. The counts are over every shortlisted company, removed ones included.
 */
export function CriteriaFilter({
  candidates,
  value,
  onChange,
  run,
}: {
  candidates: readonly Pick<Candidate, "fit">[];
  value: readonly CriterionFilterKey[];
  onChange: (next: CriterionFilterKey[]) => void;
  run: Pick<DiscoveryRun, "signals"> | null | undefined;
}) {
  const counts = criterionCounts(candidates);
  const total = candidates.length;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="float-left w-full p-0 text-sm font-semibold text-ink">
        Filter by your criteria <span className="text-[13.5px] font-normal text-ink-muted">· shows companies that match every ticked one. Confirming still uses every company you kept.</span>
      </legend>
      <div className="clear-both flex flex-wrap gap-2 pt-2">
        {visibleCriteria(run).map((f) => {
          const on = value.includes(f.key);
          return (
            <PillButton
              key={f.key}
              variant="filter"
              pressed={on}
              className="group gap-2 px-3.5 text-[13.5px]"
              onClick={() => onChange(on ? value.filter((k) => k !== f.key) : [...value, f.key])}
            >
              <span
                aria-hidden
                className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] shadow-[inset_0_0_0_1.5px_var(--p-line-strong)] group-aria-pressed:bg-accent group-aria-pressed:text-on-accent group-aria-pressed:shadow-none"
              >
                <Check className="hidden size-3 group-aria-pressed:block" strokeWidth={3} />
              </span>
              <span className="text-left">
                <b className="font-semibold">{f.label}</b>{" "}
                <span className="font-normal text-ink-muted group-aria-pressed:text-on-brand">
                  {counts[f.key]} of {total} match
                </span>
              </span>
            </PillButton>
          );
        })}
      </div>
    </fieldset>
  );
}
