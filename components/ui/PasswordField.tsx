"use client";

import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { FieldError, INPUT_CLASS, type TextFieldProps } from "@/components/ui/Field";

/** Password input with a show/hide button. The button is keyboard reachable and announces its state. */
export function PasswordField({ label, hint, error, id, className, ...rest }: Omit<TextFieldProps, "type">) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  const [visible, setVisible] = useState(false);
  return (
    <div className={cx("space-y-1.5", className)}>
      <label htmlFor={inputId} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          id={inputId}
          type={visible ? "text" : "password"}
          className={cx(INPUT_CLASS, "pr-12")}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-control text-muted-aa hover:text-ink"
        >
          {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
        </button>
      </div>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-aa">
          {hint}
        </p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
