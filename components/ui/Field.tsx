import { useId } from "react";
import { cx } from "@/lib/ui/cx";

interface FieldChrome {
  label: string;
  hint?: string;
  error?: string;
}

/** Input class shared by text-like controls. */
export const INPUT_CLASS =
  "block min-h-11 w-full rounded-control border border-muted bg-card px-3 text-base text-ink placeholder:text-muted-aa " +
  "disabled:cursor-not-allowed disabled:bg-background disabled:text-muted-aa aria-[invalid=true]:border-danger";

export interface TextFieldProps extends FieldChrome, Omit<React.ComponentProps<"input">, "id"> {
  id?: string;
}

/** Label above, hint and error below; the error is linked with aria-describedby and announced (role="alert"). */
export function TextField({ label, hint, error, id, className, ...rest }: TextFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("space-y-1.5", className)}>
      <label htmlFor={inputId} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <input id={inputId} className={INPUT_CLASS} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
      {hint ? (
        <p id={hintId} className="text-sm text-muted-aa">
          {hint}
        </p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export interface TextAreaFieldProps extends FieldChrome, Omit<React.ComponentProps<"textarea">, "id"> {
  id?: string;
}

/** Multi-line text with the same label, hint and error wiring as TextField. */
export function TextAreaField({ label, hint, error, id, className, ...rest }: TextAreaFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("space-y-1.5", className)}>
      <label htmlFor={inputId} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <textarea id={inputId} className={cx(INPUT_CLASS, "min-h-24 py-2")} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
      {hint ? (
        <p id={hintId} className="text-sm text-muted-aa">
          {hint}
        </p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  return (
    <p id={id} role="alert" className={cx("text-sm font-medium text-danger", !message && "hidden")}>
      {message}
    </p>
  );
}

export interface CheckboxOption<V extends string> {
  value: V;
  label: string;
  description?: string;
}

/** A group of checkboxes inside a fieldset with a legend, so screen readers announce the group name. */
export function CheckboxGroup<V extends string>({
  legend,
  hint,
  error,
  options,
  value,
  onChange,
  disabled,
  idPrefix,
}: {
  legend: string;
  hint?: string;
  error?: string;
  options: CheckboxOption<V>[];
  value: V[];
  onChange: (next: V[]) => void;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const auto = useId();
  const base = idPrefix ?? auto;
  const hintId = `${base}-hint`;
  const errorId = `${base}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset id={base} className="space-y-2" aria-describedby={describedBy} aria-invalid={error ? true : undefined} disabled={disabled}>
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-aa">
          {hint}
        </p>
      ) : null}
      <div className="space-y-1">
        {options.map((o) => {
          const checked = value.includes(o.value);
          const optionId = `${base}-${o.value}`;
          return (
            <label key={o.value} htmlFor={optionId} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control px-1 py-2">
              <input
                id={optionId}
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-primary"
                checked={checked}
                onChange={() => onChange(checked ? value.filter((v) => v !== o.value) : [...value, o.value])}
              />
              <span>
                <span className="block text-sm font-medium text-ink">{o.label}</span>
                {o.description ? <span className="block text-sm text-muted-aa">{o.description}</span> : null}
              </span>
            </label>
          );
        })}
      </div>
      <FieldError id={errorId} message={error} />
    </fieldset>
  );
}
