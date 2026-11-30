"use client";

import type { IcpSignal } from "@/lib/contracts/icp";
import { SIGNAL_CHOICES } from "@/lib/ui/discovery";
import { CheckboxGroup } from "@/components/ui/Field";

/** Optional "Buying signals to look for" for ONE search. A labelled group of checkboxes; none is fine. Choosing them changes neither the ICP nor the offers. */
export function SignalPicker({ idPrefix, value, onChange, disabled }: { idPrefix: string; value: IcpSignal[]; onChange: (next: IcpSignal[]) => void; disabled?: boolean }) {
  return (
    <CheckboxGroup
      idPrefix={idPrefix}
      legend="Buying signals to look for (optional)"
      hint="The search then focuses on companies that show these signs and ranks them higher. Choosing none is fine."
      options={SIGNAL_CHOICES}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  );
}
