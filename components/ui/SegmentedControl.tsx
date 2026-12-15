"use client";

import { useId } from "react";
import { cx } from "@/lib/ui/cx";

/**
 * Segmented choice (elements board D, "Daily | Weekly"): a grey track with 44 px segments; the chosen one is the dark brand
 * segment. Built as a `<fieldset>` with real radio buttons, hidden visually, so arrow keys, Tab and screen readers work
 * natively ("Daily, radio button, 1 of 2, checked").
 *
 *   <SegmentedControl legend="Group by" value={group} onChange={setGroup}
 *     options={[{ value: "day", label: "Daily" }, { value: "week", label: "Weekly" }]} />
 *
 * `legend` is the group's name (visually hidden unless `showLegend`). `disabled` turns off the whole group. `wrap` lets the segments
 * wrap onto a second line on a narrow screen instead of scrolling sideways (for long labels such as "Email and LinkedIn").
 */
export interface SegmentOption<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
}

export function SegmentedControl<V extends string>({
  legend,
  value,
  onChange,
  options,
  name,
  showLegend = false,
  disabled = false,
  wrap = false,
  className,
}: {
  legend: string;
  value: V;
  onChange: (value: V) => void;
  options: readonly SegmentOption<V>[];
  name?: string;
  showLegend?: boolean;
  disabled?: boolean;
  wrap?: boolean;
  className?: string;
}) {
  const auto = useId();
  const group = name ?? `seg-${auto}`;
  return (
    <fieldset disabled={disabled} className={cx("m-0 inline-flex max-w-full min-w-0 flex-col items-start gap-1.5 self-start border-0 p-0", className)}>
      <legend className={showLegend ? "mb-1.5 text-[13px] font-semibold text-ink" : "sr-only"}>{legend}</legend>
      <div className={cx("relative inline-flex max-w-full gap-1 rounded-[14px] bg-surface-sunken p-1", wrap ? "flex-wrap" : "overflow-x-auto")}>
        {options.map((o) => (
          <label key={o.value} className="relative inline-flex">
            <input
              type="radio"
              name={group}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
              className="peer sr-only"
            />
            <span
              className={cx(
                "inline-flex min-h-11 cursor-pointer items-center rounded-[10px] px-4 text-sm font-medium whitespace-nowrap text-ink transition-colors",
                "hover:bg-surface/70 peer-checked:bg-brand peer-checked:font-semibold peer-checked:text-on-brand peer-checked:hover:bg-brand",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
                "peer-disabled:cursor-not-allowed peer-disabled:opacity-45",
              )}
            >
              {o.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
