"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bot, ChartNoAxesColumn, LoaderCircle, LogOut, MessageSquareReply, MonitorSmartphone, Plug, ScrollText, Ban, Users, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { AUTOPILOT_HREF } from "@/lib/ui/autopilot";
import { governanceLinksFor } from "@/lib/ui/governance";
import { CONNECTIONS_HREF, LINKEDIN_SETTINGS_HREF } from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { canSeeReplies, REPLIES_HREF, REPLIES_LINK_LABEL } from "@/lib/ui/replies";
import { initials, roleWords } from "./nav";

/**
 * The account button (your initials) and its menu: organisation, email, your roles as words, Members and roles (admins
 * only), the LinkedIn companion settings (every role reads them; CR-016 phase E2), Autopilot (every role reads it; CR-018 phase F1; the header has no room for another pill), Replies (Reviewer and Admin only; CR-018 phases F3 and F4) and Sign out (shell board row 9). Laptops and desktops only; phones have these in the Menu. Opens with Enter or
 * Space; Tab moves through it; Escape or a click outside closes it and the keyboard goes back to the button.
 */
const GOVERNANCE_ICON: Record<string, LucideIcon> = { "/settings/usage": ChartNoAxesColumn, "/settings/audit": ScrollText, "/settings/cancel": Ban };

export function AccountMenu({
  orgName,
  email,
  roles,
  signingOut,
  onSignOut,
}: {
  orgName: string;
  email: string;
  roles: string[];
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account: ${email}`}
        onClick={() => setOpen((v) => !v)}
        className="flex size-11 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-brand shadow-[0_0_0_2px_var(--p-surface),0_0_0_4px_var(--p-accent)] aria-expanded:shadow-[0_0_0_2px_var(--p-surface),0_0_0_4px_var(--p-brand)]"
      >
        <span aria-hidden>{initials(email)}</span>
      </button>
      {open ? (
        <div
          ref={panel}
          id={panelId}
          className="absolute top-[calc(100%+0.75rem)] right-0 z-40 w-72 rounded-[20px] bg-surface p-4 text-left shadow-pop ring-1 ring-line"
        >
          <div className="flex items-center gap-3">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-brand">
              {initials(email)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{orgName}</p>
              <p className="truncate text-sm text-ink-muted">{email}</p>
            </div>
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-sm text-ink-muted">
            Your roles:
            {roleWords(roles).map((r) => (
              <span key={r} className="rounded-full bg-surface-sunken px-2.5 py-0.5 text-xs font-medium text-ink">
                {r}
              </span>
            ))}
          </p>
          <div className="mt-3 space-y-1 border-t border-line pt-3">
            {can(roles, "admin") ? (
              <Link
                href="/members"
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
              >
                <Users aria-hidden className="size-4" />
                Members and roles
              </Link>
            ) : null}
            <Link
              href={CONNECTIONS_HREF}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
            >
              <Plug aria-hidden className="size-4" />
              Connections
            </Link>
            <Link
              href={LINKEDIN_SETTINGS_HREF}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
            >
              <MonitorSmartphone aria-hidden className="size-4" />
              LinkedIn companion settings
            </Link>
            <Link
              href={AUTOPILOT_HREF}
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
            >
              <Bot aria-hidden className="size-4" />
              Autopilot
            </Link>
            {governanceLinksFor(roles).map((l) => {
              const Icon = GOVERNANCE_ICON[l.href];
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
                >
                  <Icon aria-hidden className="size-4" />
                  {l.label}
                </Link>
              );
            })}
            {canSeeReplies(roles) ? (
              <Link
                href={REPLIES_HREF}
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
              >
                <MessageSquareReply aria-hidden className="size-4" />
                {REPLIES_LINK_LABEL}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={onSignOut}
              disabled={signingOut}
              aria-busy={signingOut || undefined}
              className={cx(
                "flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink hover:bg-surface-sunken",
                "disabled:cursor-not-allowed disabled:opacity-60",
              )}
            >
              {signingOut ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <LogOut aria-hidden className="size-4" />}
              Sign out
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
