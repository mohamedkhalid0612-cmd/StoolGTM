"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bell, CalendarCheck, CalendarClock, CircleAlert, FileUp, FlaskConical, Handshake, HandHelping, MessageSquareReply, Pause, RefreshCw, Search, Tag, X, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { IconButton } from "@/components/ui/IconButton";
import { Popover } from "@/components/ui/Popover";
import { describeNotification, unreadLabel, type NotificationIconKey, type NotificationView } from "@/lib/ui/shell-notifications";
import { useNotifications, type NotificationsModel } from "./useNotifications";
import { useIsWide } from "./useMediaQuery";

/**
 * The notifications bell (CR-012 App frame board row 8): a round button with the number of unread events, and a list of what
 * happened in the last 30 days (research finished, a Discover search, an import, a hold, offers chosen, a follow-up date that has arrived, and from the LinkedIn companion a stop that needs a person and a contact who accepted). Every role sees the
 * organisation's events; read marks are per person. Opening a row goes to the page it is about and marks it read; "Mark all as
 * read" clears the number. The list is checked every minute and when you come back to the tab.
 *
 *   <NotificationsBell />        in the top bar, between search and your initials
 *
 * From 768 px the list is a popover under the bell; on a phone it is a full-width panel under the bar with its own Close
 * button, and the Tab key stays inside it. Enter or Space on the bell opens it and moves the keyboard into it; Escape, a click
 * outside or Close closes it and the keyboard goes back to the bell. Screen readers hear "Notifications, 3 unread".
 */
export function NotificationsBell() {
  const model = useNotifications();
  const wide = useIsWide();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const close = () => setOpen(false);
  function toggle() {
    if (!open) void model.refresh(); // the list is current when it opens
    setOpen((v) => !v);
  }

  const showCount = model.status === "ready" && model.unread > 0;

  return (
    <div className="relative">
      <IconButton
        ref={button}
        label="Notifications"
        icon={Bell}
        indicator={showCount ? { count: model.unread, label: unreadLabel(model.unread) } : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      />
      {wide ? (
        <Popover open={open} onClose={close} anchorRef={button} align="end" id={panelId} role="dialog" aria-label="Notifications" className="mt-2.5 w-[400px]">
          <NotificationsPanelBody model={model} onPick={close} />
        </Popover>
      ) : (
        <PhonePanel open={open} onClose={close} returnFocusRef={button} id={panelId}>
          <NotificationsPanelBody model={model} onPick={close} onClose={close} />
        </PhonePanel>
      )}
    </div>
  );
}

/** The phone's panel: a modal <dialog> from just under the bar to the bottom of the screen (so Tab stays inside it). */
function PhonePanel({
  open,
  onClose,
  returnFocusRef,
  id,
  children,
}: {
  open: boolean;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
  id: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) {
      dialog.close();
      returnFocusRef.current?.focus();
    }
  }, [open, returnFocusRef]);

  return (
    <dialog
      ref={ref}
      id={id}
      aria-label="Notifications"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-x-0 top-16 bottom-0 m-0 h-[calc(100dvh-4rem)] max-h-none w-full max-w-none overflow-hidden border-t border-line bg-surface p-0 text-ink shadow-[0_-1px_0_var(--p-line)] backdrop:bg-transparent"
    >
      {open ? <div className="flex h-full flex-col px-2 pt-2 pb-4">{children}</div> : null}
    </dialog>
  );
}

const ICONS: Record<NotificationIconKey, LucideIcon> = {
  research: FlaskConical,
  import: FileUp,
  discover: Search,
  hold: Pause,
  offer: Tag,
  follow_up: CalendarClock,
  linkedin_needs_person: HandHelping,
  linkedin_accepted: Handshake,
  reply: MessageSquareReply, // CR-018: a reply that needs a person
  meeting: CalendarCheck, // CR-018: a meeting was booked
};

/** The panel itself (header, states, list). Exported so the markup of every state can be tested without a browser. */
export function NotificationsPanelBody({ model, onPick, onClose }: { model: NotificationsModel; onPick: () => void; onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");

  // Opening moves the keyboard into the panel: Mark all as read first, then each notification (nothing to press: the panel itself).
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>("button, a[href]");
    (first ?? ref.current)?.focus();
  }, []);

  // "Mark all as read" removes the button the keyboard is on: keep it inside the panel and say what happened.
  function markAll() {
    void model.markAllRead();
    setSaid("All notifications marked as read.");
    ref.current?.focus();
  }

  const asOf = model.asOf ? new Date(model.asOf) : null;
  const views = model.status === "ready" && asOf ? model.items.map((i) => describeNotification(i, asOf)) : [];

  return (
    <div ref={ref} tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-0.5 outline-none">
      <div className={cx("flex items-center justify-between", onClose ? "pl-2" : "px-2")}>
        <h2 className="text-base font-semibold">
          Notifications
        </h2>
        <span className="flex items-center gap-1.5">
          {model.status === "ready" && model.unread > 0 ? (
            <button
              type="button"
              onClick={markAll}
              className="inline-flex min-h-11 items-center text-[13px] font-semibold text-link underline underline-offset-[3px]"
            >
              Mark all as read
            </button>
          ) : null}
          {onClose ? <IconButton label="Close notifications" icon={X} onClick={onClose} /> : null}
        </span>
      </div>

      <p role="status" className="sr-only">
        {said}
      </p>

      {model.actionError ? (
        <div role="alert" className="mx-2 mb-1 flex items-start gap-2.5 rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-normal text-danger">
          <CircleAlert aria-hidden className="mt-0.5 size-[18px] shrink-0" />
          <p className="min-w-0 flex-1">{model.actionError}</p>
        </div>
      ) : null}

      {model.status === "loading" ? <LoadingRows /> : null}

      {model.status === "error" ? (
        <div role="alert" className="flex items-center gap-2.5 rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-normal text-danger">
          <CircleAlert aria-hidden className="size-[18px] shrink-0" />
          <p className="min-w-0 flex-1">We could not load your notifications.</p>
          <button
            type="button"
            onClick={() => void model.retry()}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[14px] bg-surface-sunken px-3.5 text-[13.5px] font-semibold text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
          >
            <RefreshCw aria-hidden className="size-4" />
            Try again
          </button>
        </div>
      ) : null}

      {model.status === "ready" && views.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
          <Bell aria-hidden className="size-6 text-brand" strokeWidth={1.8} />
          <h3 className="text-base leading-[1.3] font-bold">No notifications yet</h3>
          <p className="text-sm text-balance text-ink-muted">
            Finished research, searches, imports, holds, offer choices and due follow-ups from the last {model.windowDays} days show here.
          </p>
        </div>
      ) : null}

      {model.status === "ready" && views.length > 0 ? (
        <>
          <FadingList>
            {views.map((v) => (
              <li key={v.key}>
                <Row
                  view={v}
                  onOpen={() => {
                    model.markRead(v.key);
                    onPick();
                  }}
                />
              </li>
            ))}
          </FadingList>
          <p className="mx-2 mt-1.5 mb-0.5 text-xs text-ink-muted">Showing the last {model.windowDays} days</p>
        </>
      ) : null}
    </div>
  );
}

function Row({ view, onOpen }: { view: NotificationView; onOpen: () => void }) {
  const Icon = ICONS[view.icon];
  return (
    <Link
      href={view.href}
      onClick={onOpen}
      className={cx(
        "relative flex min-h-14 items-start gap-2.5 rounded-[12px] px-2 py-2.5 text-ink no-underline hover:bg-surface-sunken hover:text-ink",
        view.unread ? "bg-[color-mix(in_srgb,var(--p-accent-soft)_60%,var(--p-surface))]" : "",
      )}
    >
      <span aria-hidden className="inline-flex size-8 flex-none items-center justify-center rounded-full bg-surface-sunken text-brand">
        <Icon className="size-4" strokeWidth={1.8} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 pr-3.5 text-[13.5px] leading-[1.4]">
        <span className={view.unread ? "" : "text-ink-muted"}>
          {view.unread ? <span className="sr-only">Unread: </span> : null}
          {view.parts.map((p, i) => (p.strong ? <b key={i}>{p.text}</b> : <span key={i}>{p.text}</span>))}
        </span>
        <em className="text-xs leading-[1.4] text-ink-muted not-italic">{view.detail}</em>
      </span>
      {view.unread ? <i aria-hidden className="absolute top-4 right-2.5 size-2 rounded-full bg-brand" /> : null}
    </Link>
  );
}

/** The list scrolls inside the panel; while more is below, its last rows fade out (the board's fade), and the fade goes at the bottom. */
function FadingList({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [fade, setFade] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (el) setFade(el.scrollHeight > el.clientHeight + 1 && el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  return (
    <ul
      ref={ref}
      onScroll={measure}
      className={cx(
        "flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain [scrollbar-color:var(--p-line-strong)_transparent] [scrollbar-width:thin] md:max-h-[408px] md:flex-none",
        fade ? "[mask-image:linear-gradient(to_bottom,var(--p-ink)_calc(100%-52px),transparent)]" : "",
      )}
    >
      {children}
    </ul>
  );
}

function LoadingRows() {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="mx-2 my-2 text-sm text-ink-muted">Loading notifications…</p>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden className="flex min-h-14 items-start gap-2.5 px-2 py-2.5">
          <span className="size-8 flex-none animate-pulse rounded-full bg-surface-sunken motion-reduce:animate-none" />
          <span className="flex flex-1 flex-col gap-2 pt-1">
            <span className="h-3 w-4/5 animate-pulse rounded-md bg-surface-sunken motion-reduce:animate-none" />
            <span className="h-3 w-2/5 animate-pulse rounded-md bg-surface-sunken motion-reduce:animate-none" />
          </span>
        </div>
      ))}
    </div>
  );
}
