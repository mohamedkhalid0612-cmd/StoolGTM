import { useId } from "react";
import { FieldError } from "@/components/ui/Field";

/**
 * The attestation checkbox (FR-IMP-4, AC04). The wording is fixed: the user confirms the data was collected lawfully
 * and may be used. Everything that sends data stays disabled until this is ticked.
 */
export function Attestation({ checked, onChange, error, id, subject }: { checked: boolean; onChange: (v: boolean) => void; error?: string; id?: string; subject: "list" | "details" }) {
  const auto = useId();
  const inputId = id ?? auto;
  const errorId = `${inputId}-error`;
  return (
    <div className="space-y-1.5 rounded-control border border-line bg-background p-4">
      <label htmlFor={inputId} className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          id={inputId}
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-primary"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        <span>
          <span className="block text-sm font-medium text-ink">I confirm this {subject} was collected lawfully and I may use it for business research and outreach.</span>
          <span className="block text-sm text-muted-aa">Your name, the time and the file name are recorded with the import.</span>
        </span>
      </label>
      <FieldError id={errorId} message={error} />
    </div>
  );
}
