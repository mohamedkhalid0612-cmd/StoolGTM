"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { Popover, PopoverItem } from "../Popover";

/**
 * The card's "…" menu (elements board C and E): a 40 px circle inside a 44 px touch area, opening a small list of actions.
 * Rendered only when the card has real actions: with an empty `actions` list it renders nothing (no dead control, AC70).
 *
 *   <CardMenu label="Actions for Companies added" actions={[
 *     { label: "Open Companies", icon: Building2, href: "/companies" },
 *     { label: "Show as table", icon: Table, onSelect: () => setTable(true) },
 *   ]} />
 *
 * Each action is a link (`href`) or a button (`onSelect`); choosing one closes the menu. Escape or a click outside closes
 * it and Escape puts the keyboard back on the "…" button. States: default, hover (grey), open (grey, darker edge), focus ring.
 */
export interface CardMenuAction {
  label: string;
  icon?: LucideIcon;
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
}

export function CardMenu({ actions, label = "Card actions", className }: { actions: readonly CardMenuAction[]; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);

  if (actions.length === 0) return null;
  return (
    <div className={cx("relative shrink-0", className)}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="group inline-flex size-11 items-center justify-center rounded-full focus-visible:outline-none"
      >
        <span
          aria-hidden
          className={cx(
            "inline-flex size-10 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors group-hover:bg-surface-sunken",
            "group-aria-expanded:border-line-strong group-aria-expanded:bg-surface-sunken",
            "group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus",
          )}
        >
          <Ellipsis className="size-[18px]" strokeWidth={2.4} />
        </span>
      </button>
      <Popover id={id} open={open} onClose={close} anchorRef={button} align="end" className="w-56">
        <ul className="flex flex-col">
          {actions.map((a) => (
            <li key={a.label}>
              <PopoverItem
                icon={a.icon}
                href={a.href}
                disabled={a.disabled}
                onClick={() => {
                  setOpen(false);
                  a.onSelect?.();
                }}
              >
                {a.label}
              </PopoverItem>
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}
