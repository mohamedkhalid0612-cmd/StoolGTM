"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { cx } from "@/lib/ui/cx";

/**
 * A panel that opens next to its button (elements board A "Popover / menu: lifted shadow", C card menu, D date range).
 * Controlled: the page owns the button and the `open` state; the Popover handles closing and placement.
 *
 *   const [open, setOpen] = useState(false);
 *   const button = useRef<HTMLButtonElement>(null);
 *   const id = useId();
 *   <div className="relative">
 *     <IconButton ref={button} label="Card actions" icon={Ellipsis} aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} />
 *     <Popover id={id} open={open} onClose={() => setOpen(false)} anchorRef={button} align="end" className="w-56">…</Popover>
 *   </div>
 *
 * - Escape closes it and puts the keyboard back on the button; a click or tap outside closes it (focus stays where it went).
 * - Edge flip: it opens below the button, aligned to `align`; if it would run off the right or left side of the screen it
 *   aligns to the other edge, and near the bottom of the screen it opens above (when there is room).
 * - Rendered only while open. Give it `role="dialog"` and `aria-label` when it holds a form; a plain list of links needs neither.
 * - It fades in; the movement is off under reduced motion (MotionConfig in providers.tsx).
 */
export function Popover({
  open,
  onClose,
  anchorRef,
  align = "start",
  id,
  role,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  align?: "start" | "end";
  id?: string;
  role?: "dialog" | "menu" | "listbox";
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ end: boolean; above: boolean }>({ end: align === "end", above: false });

  // Measure once the panel is on screen, before the browser paints it, and flip it inside the viewport.
  useLayoutEffect(() => {
    if (!open || !panel.current || !anchorRef.current) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const a = anchorRef.current.getBoundingClientRect();
    const w = panel.current.offsetWidth;
    const h = panel.current.offsetHeight;
    let end = align === "end";
    if (!end && a.left + w > vw - 8 && a.right - w >= 8) end = true;
    else if (end && a.right - w < 8 && a.left + w <= vw - 8) end = false;
    const above = a.bottom + 8 + h > vh - 8 && a.top - 8 - h >= 8;
    // Placement depends on the measured layout, which only exists after render.
    setPlace((p) => (p.end === end && p.above === above ? p : { end, above }));
  }, [open, align, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchorRef.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchorRef.current?.contains(t)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;
  return (
    <motion.div
      ref={panel}
      id={id}
      role={role}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledby}
      initial={{ opacity: 0, y: place.above ? 4 : -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      className={cx(
        "absolute z-40 max-w-[calc(100vw-1rem)] rounded-[18px] bg-surface p-2.5 text-left text-ink",
        "shadow-[0_0_0_1px_var(--p-line),0_24px_48px_-20px_color-mix(in_srgb,var(--p-ink)_38%,transparent),0_4px_10px_color-mix(in_srgb,var(--p-ink)_8%,transparent)]",
        place.end ? "right-0" : "left-0",
        place.above ? "bottom-[calc(100%+0.5rem)]" : "top-[calc(100%+0.5rem)]",
        className,
      )}
    >
      {children}
    </motion.div>
  );
}

/**
 * Menu rows inside a Popover (`.mi` on the boards): 44 px rows with an optional icon. Links or buttons, never a role="menu"
 * (a simple list of actions that Tab moves through, like the account menu).
 */
export function PopoverItem({
  icon: Icon,
  href,
  onClick,
  current = false,
  disabled = false,
  children,
}: {
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  href?: string;
  onClick?: () => void;
  current?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const cls = cx(
    "flex min-h-11 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-sm text-ink no-underline transition-colors hover:bg-surface-sunken hover:text-ink",
    current && "bg-surface-sunken font-semibold",
    "disabled:cursor-not-allowed disabled:opacity-45",
  );
  const icon = Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null;
  if (href && !disabled) {
    return (
      <Link href={href} onClick={onClick} aria-current={current ? "true" : undefined} className={cls}>
        {icon}
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-current={current ? "true" : undefined} className={cls}>
      {icon}
      {children}
    </button>
  );
}
