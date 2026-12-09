"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronDown, CircleAlert } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { Popover } from "@/components/ui/Popover";
import { Sheet } from "@/components/ui/Sheet";
import { PillButton } from "@/components/ui/Pill";
import {
  COMPARE_OPTIONS,
  RANGE_PRESETS,
  comparedRange,
  formatRange,
  presetFor,
  presetRange,
  rangeButtonWords,
  rangeError,
  type DateRangeState,
  type PresetId,
} from "@/lib/ui/date-range";
import type { ActivityCompare } from "@/lib/contracts/dashboard";
import { useIsPhone } from "./hooks";

/**
 * The Home date range (CR-012 Home board "Date range", "Date range open", "sheet from the bottom"; page choices Home).
 *
 *   <DateRangeControl today="2026-12-03" state={state} onApply={(next) => update(next)} />
 *
 * - Two raised segments in a grey 44 px holder: the range, the words "compared to", and the range it is compared with ("4 Nov – 3 Dec
 *   compared to 5 Oct – 3 Nov"). Without a comparison there is one segment. Either segment opens the same panel.
 * - From 768 px the panel is a popover under the control; below that it is a sheet from the bottom named "Dates", and the control is one
 *   segment with the preset's name ("Last 30 days"). `RangeCompareLine` then says the two ranges in words under the page header.
 * - Range: Last 7 / 30 / 90 days, This month, Custom dates. Custom dates are two native date inputs. Compare to: Previous period,
 *   Previous year, No comparison (a native select).
 * - Nothing changes until Apply. Cancel and Escape close without applying. Focus moves to the chosen range when the panel opens and
 *   goes back to the segment that opened it. An end date before the start date (or a range over 366 days) is told in words under "To"
 *   and Apply does not apply it.
 * - `onApply` gets the range and the comparison; the Daily / Weekly choice is a separate control on the page.
 */
export interface DateRangeChange {
  from: string;
  to: string;
  compare: ActivityCompare;
}

interface Draft extends DateRangeChange {
  preset: PresetId;
}

const SEGMENT =
  "inline-flex min-h-9 items-center gap-2 rounded-[11px] bg-surface px-3 text-sm font-medium whitespace-nowrap text-ink shadow-[0_1px_2px_color-mix(in_srgb,var(--p-ink)_14%,transparent),0_6px_12px_-8px_color-mix(in_srgb,var(--p-ink)_30%,transparent)] transition-colors hover:bg-surface-raised";

export function DateRangeControl({ today, state, onApply }: { today: string; state: DateRangeState; onApply: (next: DateRangeChange) => void }) {
  const phone = useIsPhone();
  const panelId = useId();
  const holder = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(state, today));

  const compared = comparedRange(state);
  const rangeText = formatRange(state, today);
  const comparedText = compared ? formatRange(compared, today) : null;

  function openFrom(el: HTMLElement) {
    opener.current = el;
    setDraft(draftFrom(state, today));
    setOpen(true);
  }
  function close() {
    setOpen(false);
    opener.current?.focus();
  }
  function apply() {
    const problem = rangeError(draft.from, draft.to);
    if (problem) return;
    onApply({ from: draft.from, to: draft.to, compare: draft.compare });
    close();
  }

  const segmentProps = (label: string) => ({
    type: "button" as const,
    "aria-haspopup": "dialog" as const,
    "aria-expanded": open,
    "aria-controls": open ? panelId : undefined,
    "aria-label": label,
    className: SEGMENT,
  });

  const panel = (
    <RangePanel
      draft={draft}
      today={today}
      onChange={setDraft}
      onApply={apply}
      compact={phone}
      autoFocus={open}
    />
  );

  return (
    <div
      ref={holder}
      // Escape in the popover puts the keyboard "back on the anchor": the holder hands it to the segment that opened the panel.
      tabIndex={-1}
      onFocus={(e) => {
        if (e.target === e.currentTarget) opener.current?.focus();
      }}
      className="relative"
    >
      {phone ? (
        <button {...segmentProps(`Date range: ${rangeButtonWords(state, today)}. Change dates`)} onClick={(e) => openFrom(e.currentTarget)} className={cx(SEGMENT, "min-h-11 rounded-[14px]")}>
          <CalendarDays aria-hidden className="size-4 shrink-0" />
          {rangeButtonWords(state, today)}
          <ChevronDown aria-hidden className="size-[15px] shrink-0" />
        </button>
      ) : (
        <div className="flex min-h-11 items-center gap-1.5 rounded-[14px] bg-surface-sunken p-1">
          <button {...segmentProps(`Date range: ${rangeText}`)} onClick={(e) => openFrom(e.currentTarget)}>
            <CalendarDays aria-hidden className="size-4 shrink-0" />
            {rangeText}
            <ChevronDown aria-hidden className="size-[15px] shrink-0" />
          </button>
          {comparedText ? (
            <>
              <span className="text-[13px] text-ink-muted">compared to</span>
              <button {...segmentProps(`Compared to: ${comparedText}`)} onClick={(e) => openFrom(e.currentTarget)}>
                <CalendarDays aria-hidden className="size-4 shrink-0" />
                {comparedText}
                <ChevronDown aria-hidden className="size-[15px] shrink-0" />
              </button>
            </>
          ) : null}
        </div>
      )}

      {phone ? (
        <Sheet
          open={open}
          onClose={close}
          title="Dates"
          closeLabel="Close dates"
          side="bottom"
          returnFocusRef={opener}
          footer={<RangeButtons onApply={apply} onCancel={close} />}
        >
          {panel}
        </Sheet>
      ) : (
        <Popover id={panelId} open={open} onClose={() => setOpen(false)} anchorRef={holder} align="start" role="dialog" aria-label="Dates" className="w-[34rem] p-4">
          {panel}
          <RangeButtons onApply={apply} onCancel={close} className="mt-3 justify-end" />
        </Popover>
      )}
    </div>
  );
}

/** "4 Nov – 3 Dec compared to 5 Oct – 3 Nov": the phone's line under the page header (the control there shows only the preset's name). */
export function RangeCompareLine({ today, state, className }: { today: string; state: DateRangeState; className?: string }) {
  const compared = comparedRange(state);
  return (
    <p className={cx("m-0 text-[13px] text-ink-muted", className)}>
      {formatRange(state, today)}
      {compared ? ` compared to ${formatRange(compared, today)}` : ""}
    </p>
  );
}

function draftFrom(state: DateRangeState, today: string): Draft {
  return { from: state.from, to: state.to, compare: state.compare, preset: presetFor(state, today) };
}

function RangeButtons({ onApply, onCancel, className }: { onApply: () => void; onCancel: () => void; className?: string }) {
  return (
    <div className={cx("flex flex-wrap gap-2", className)}>
      <PillButton variant="sunken" size="sm" onClick={onCancel}>
        Cancel
      </PillButton>
      <button
        type="button"
        onClick={onApply}
        className="inline-flex min-h-11 items-center justify-center rounded-[12px] bg-brand px-5 text-[13.5px] font-semibold text-on-brand transition-colors hover:bg-brand-strong"
      >
        Apply
      </button>
    </div>
  );
}

const LABEL = "m-0 mb-1.5 text-xs font-semibold tracking-wide text-ink-muted uppercase";
const INPUT =
  "min-h-11 w-full rounded-[12px] bg-surface-sunken px-3 text-sm text-ink shadow-[inset_0_0_0_1px_transparent] aria-invalid:shadow-[inset_0_0_0_2px_var(--p-danger)]";

function RangePanel({
  draft,
  today,
  onChange,
  onApply,
  compact,
  autoFocus,
}: {
  draft: Draft;
  today: string;
  onChange: (next: Draft) => void;
  onApply: () => void;
  compact: boolean;
  autoFocus: boolean;
}) {
  const group = useId();
  const errorId = useId();
  const root = useRef<HTMLDivElement>(null);
  const problem = rangeError(draft.from, draft.to);
  const toInvalid = problem?.field === "to";
  const fromInvalid = problem?.field === "from";

  // Focus the chosen range when the panel opens (the popover or the sheet is already on screen when this effect runs).
  useEffect(() => {
    if (!autoFocus) return;
    // One frame later: a sheet is opened by its own effect, which runs after this one.
    const id = requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>("input[type=radio]:checked")?.focus());
    return () => cancelAnimationFrame(id);
  }, [autoFocus]);

  function choose(id: PresetId) {
    if (id === "custom") return onChange({ ...draft, preset: "custom" });
    const r = presetRange(id, today);
    onChange({ ...draft, preset: id, from: r.from, to: r.to });
  }
  function setDate(field: "from" | "to", value: string) {
    onChange({ ...draft, preset: "custom", [field]: value });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
      className={cx("grid gap-4", compact ? "grid-cols-1" : "grid-cols-[11rem_minmax(0,1fr)]")}
    >
      <div ref={root} role="radiogroup" aria-label="Range">
        <p className={LABEL}>Range</p>
        <div className={cx("grid gap-1", compact && "grid-cols-2")}>
          {RANGE_PRESETS.map((p) => (
            <label
              key={p.id}
              className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[12px] px-2.5 text-sm text-ink hover:bg-surface-sunken has-[:checked]:bg-surface-sunken has-[:checked]:font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
            >
              <input type="radio" name={group} value={p.id} checked={draft.preset === p.id} onChange={() => choose(p.id)} className="size-4 shrink-0 accent-brand focus-visible:outline-none" />
              {p.label}
            </label>
          ))}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div>
          <p className={LABEL}>Custom dates</p>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-ink">
              From
              <input type="date" value={draft.from} onChange={(e) => setDate("from", e.target.value)} aria-invalid={fromInvalid || undefined} aria-describedby={fromInvalid ? errorId : undefined} className={INPUT} />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-ink">
              To
              <input type="date" value={draft.to} onChange={(e) => setDate("to", e.target.value)} aria-invalid={toInvalid || undefined} aria-describedby={toInvalid ? errorId : undefined} className={INPUT} />
            </label>
          </div>
          {problem ? (
            <p id={errorId} role="alert" className="mt-2 mb-0 flex items-start gap-1.5 text-[13px] font-medium text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {problem.message}
            </p>
          ) : null}
        </div>
        <label className="flex flex-col gap-1 text-sm">
          <span className={LABEL}>Compare to</span>
          <span className="relative inline-flex">
            <select value={draft.compare} onChange={(e) => onChange({ ...draft, compare: e.target.value as ActivityCompare })} className={cx(INPUT, "appearance-none pr-9 font-medium")}>
              {COMPARE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-[15px] -translate-y-1/2 text-ink" />
          </span>
        </label>
      </div>
      {/* Pressing Enter in a date field applies; the visible buttons sit under the panel. */}
      <button type="submit" hidden aria-hidden tabIndex={-1} />
    </form>
  );
}
