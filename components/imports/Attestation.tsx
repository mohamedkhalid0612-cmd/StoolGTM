import { useId } from "react";
import { CheckBox, FieldMessage } from "./parts";

/**
 * The attestation checkbox (FR-IMP-4, AC04). The wording is fixed: the user confirms the data was collected lawfully and
 * may be used. Everything that sends data stays disabled until this is ticked. Import choice A2: the second line names what
 * is recorded ("Your account, the time and the file name are recorded with the import." for a list;
 * "Your account and the time are recorded when a company is created." for one company by hand).
 */
const WORDS = {
  list: {
    first: "I confirm this list was collected lawfully and I may use it for business research and outreach.",
    recorded: "Your account, the time and the file name are recorded with the import.",
  },
  details: {
    first: "I confirm these details were collected lawfully and I may use them for business research and outreach.",
    recorded: "Your account and the time are recorded when a company is created.",
  },
} as const;

export function Attestation({ checked, onChange, error, id, subject }: { checked: boolean; onChange: (v: boolean) => void; error?: string; id?: string; subject: "list" | "details" }) {
  const auto = useId();
  const inputId = id ?? auto;
  const errorId = `${inputId}-error`;
  const words = WORDS[subject];
  return (
    <div className="flex flex-col gap-1.5 rounded-2xl bg-surface-sunken px-3.5 py-2">
      <CheckBox id={inputId} checked={checked} onChange={onChange} invalid={!!error} describedBy={error ? errorId : undefined}>
        <span className="flex flex-col gap-[3px] leading-[1.45]">
          <b className="font-semibold">{words.first}</b>
          <span className="text-[13px] text-ink-muted">{words.recorded}</span>
        </span>
      </CheckBox>
      <FieldMessage id={errorId} message={error} />
    </div>
  );
}
