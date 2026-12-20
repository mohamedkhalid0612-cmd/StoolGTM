"use client";

import { useEffect, useId, useRef } from "react";
import Link from "next/link";
import { Ban, Bot, ChartNoAxesColumn, LoaderCircle, LogOut, MessageSquareReply, MonitorSmartphone, Plug, ScrollText, X, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { AUTOPILOT_HREF } from "@/lib/ui/autopilot";
import { governanceLinksFor } from "@/lib/ui/governance";
import { CONNECTIONS_HREF, LINKEDIN_SETTINGS_HREF } from "@/lib/ui/linkedin";
import { canSeeReplies, REPLIES_HREF, REPLIES_LINK_LABEL } from "@/lib/ui/replies";
import { Wordmark } from "./Wordmark";
import { isActive, roleWords, type NavItem } from "./nav";

const GOVERNANCE_ICON: Record<string, LucideIcon> = { "/settings/usage": ChartNoAxesColumn, "/settings/audit": ScrollText, "/settings/cancel": Ban };

/**
 * The Menu below 1,280 px (shell board row 5): a native modal <dialog>, so Tab stays inside and the page behind cannot
 * be reached. Laptops and tablets get a panel from the right over a dimmed page; phones get the whole screen. The pages
 * come first, then your organisation, email, roles and Sign out. "Close menu", Escape or choosing a page closes it, and
 * the keyboard goes back to the Menu button.
 */
export function MenuSheet({
  open,
  onClose,
  items,
  pathname,
  orgName,
  email,
  roles,
  signingOut,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  items: NavItem[];
  pathname: string;
  orgName: string;
  email: string;
  roles: string[];
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A click on the dimmed page behind the panel closes it.
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx(
        "m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-surface p-0 text-ink backdrop:bg-ink/40",
        "md:ml-auto md:w-[22rem] md:rounded-l-[24px] md:shadow-pop",
      )}
    >
      <div className="flex min-h-full flex-col gap-6 p-4 md:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="sr-only">
            Menu
          </h2>
          <Wordmark className="md:hidden" onClick={onClose} />
          <span aria-hidden className="hidden text-card-title font-medium text-ink md:block">
            Menu
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-line-strong"
          >
            <X aria-hidden className="size-4" />
            Close menu
          </button>
        </div>

        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={onClose}
                className={cx(
                  "flex min-h-12 items-center gap-3 rounded-control px-4 text-[15px] font-medium no-underline",
                  active ? "pill-active hover:text-on-nav-active" : "text-ink hover:bg-surface-sunken hover:text-ink",
                )}
              >
                <item.icon aria-hidden className="size-[1.125rem] shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3 rounded-[20px] bg-surface-sunken p-4">
          <div className="space-y-0.5 text-sm">
            <p className="font-semibold text-ink">{orgName}</p>
            <p className="text-ink-muted">{email}</p>
            <p className="text-ink-muted">Roles: {roleWords(roles).join(", ")}</p>
          </div>
          <Link
            href={CONNECTIONS_HREF}
            onClick={onClose}
            aria-current={isActive(pathname, CONNECTIONS_HREF) ? "page" : undefined}
            className="flex min-h-11 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
          >
            <Plug aria-hidden className="size-4" />
            Connections
          </Link>
          <Link
            href={LINKEDIN_SETTINGS_HREF}
            onClick={onClose}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink no-underline hover:border-line-strong"
          >
            <MonitorSmartphone aria-hidden className="size-4" />
            LinkedIn companion settings
          </Link>
          <Link
            href={AUTOPILOT_HREF}
            onClick={onClose}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink no-underline hover:border-line-strong"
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
                onClick={onClose}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink no-underline hover:border-line-strong"
              >
                <Icon aria-hidden className="size-4" />
                {l.label}
              </Link>
            );
          })}
          {canSeeReplies(roles) ? (
            <Link
              href={REPLIES_HREF}
              onClick={onClose}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink no-underline hover:border-line-strong"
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
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-brand hover:border-brand disabled:cursor-not-allowed disabled:opacity-60"
          >
            {signingOut ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <LogOut aria-hidden className="size-4" />}
            Sign out
          </button>
        </div>
      </div>
    </dialog>
  );
}
