"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { PillButton } from "@/components/ui/Pill";
import { Wordmark } from "@/components/shell/Wordmark";
import { BTN, BTN_ACCENT } from "./styles";

const LINKS = [
  { href: "#how", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#guardrails", label: "Guardrails" },
  { href: "#faq", label: "FAQ" },
];

/**
 * The landing bar, built from the app's top-bar pieces (Landing board, choices B2 and A1): logo, the four section links as
 * plain pills from 1,280 px, a grey "Sign in" pill (from 640 px) and the jade "Get started" pill. Below 1,280 px the links
 * move into the Menu: a round icon button on phones, a grey "Menu" pill from 640 px. The Menu is a native modal dialog, like
 * the app's Menu sheet: a panel from the right from 768 px, the whole screen below it; Tab stays inside, Escape, "Close
 * menu" or any link closes it and the keyboard goes back to the Menu button. Because the menu covers the bar, "Sign in" and
 * "Get started" are repeated at its end. Once the page scrolls a thin line and a soft shadow appear under the bar. The four
 * links stay plain (no dark pill for the section on screen).
 */
export function LandingNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // The menu only exists below 1,280 px: if the window grows past it while the menu is open, close it.
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 80rem)");
    const onChange = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [open]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) {
      el.close();
      // The keyboard goes back to the Menu button (after the dialog has closed, so the button can take focus).
      button.current?.focus();
    }
  }, [open]);

  function close() {
    setOpen(false);
  }

  return (
    <header
      className={cx(
        "sticky top-0 z-30 bg-canvas/85 backdrop-blur transition-shadow",
        scrolled ? "shadow-[0_1px_0_var(--p-line),0_12px_24px_-20px_color-mix(in_srgb,var(--p-ink)_40%,transparent)]" : "",
      )}
    >
      {/* First stop for the keyboard: hidden until it takes focus, then shown at the top left. It sits inside the bar so it belongs to a landmark. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-on-brand"
      >
        Skip to main content
      </a>
      <div className="mx-auto flex h-16 w-full max-w-[90rem] items-center gap-2.5 px-4 sm:h-[4.5rem] sm:px-6">
        <Wordmark href="/" className="shrink-0 text-[1.0625rem] sm:text-xl" />
        <nav aria-label="Main" className="ml-5 hidden items-center gap-0.5 xl:flex">
          {LINKS.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="inline-flex h-11 items-center rounded-[12px] px-3.5 text-[14.5px] font-medium whitespace-nowrap text-ink no-underline hover:bg-surface/70 hover:text-ink"
            >
              {l.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <PillButton href="/sign-in" variant="sunken" className="max-sm:hidden">
            Sign in
          </PillButton>
          <PillButton href="/sign-up" variant="accent" size="sm" className="sm:rounded-[14px] sm:px-4 sm:text-sm">
            Get started
          </PillButton>
          <button
            ref={button}
            type="button"
            aria-label="Menu"
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
            className={cx(
              "inline-flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-surface-sunken xl:hidden",
              "sm:size-auto sm:min-h-11 sm:gap-1.5 sm:rounded-[14px] sm:border-0 sm:bg-surface-sunken sm:px-4 sm:text-sm sm:font-medium",
            )}
          >
            <Menu aria-hidden className="size-[18px] sm:size-4" strokeWidth={1.8} />
            <span aria-hidden className="max-sm:hidden">
              Menu
            </span>
          </button>
        </div>
      </div>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          // A click on the dimmed page behind the panel closes it.
          if (e.target === e.currentTarget) close();
        }}
        className="m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-surface p-0 text-ink backdrop:bg-ink/40 md:ml-auto md:w-[22rem] md:rounded-l-[24px] md:shadow-pop"
      >
        <div className="flex min-h-full flex-col gap-6 p-4 md:p-5">
          <div className="-mx-4 -mt-4 flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 md:-mx-5 md:-mt-5 md:px-5">
            <h2 id={titleId} className="sr-only">
              Menu
            </h2>
            <Wordmark href="/" className="text-[1.0625rem] md:hidden" onClick={close} />
            <span aria-hidden className="hidden text-card-title font-medium text-ink md:block">
              Menu
            </span>
            <button
              type="button"
              onClick={close}
              className="inline-flex min-h-11 items-center gap-2 rounded-[14px] bg-surface-sunken px-4 text-sm font-medium text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
            >
              <X aria-hidden className="size-4" />
              Close menu
            </button>
          </div>

          <nav aria-label="Main" className="flex flex-col gap-1">
            {LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={close}
                className="flex min-h-12 items-center rounded-control px-4 text-[15px] font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
              >
                {l.label}
              </a>
            ))}
          </nav>

          <div className="mt-auto flex flex-col gap-2 border-t border-line pt-4">
            <Link
              href="/sign-in"
              className="flex min-h-12 items-center rounded-control px-4 text-[15px] font-medium text-ink no-underline hover:bg-surface-sunken hover:text-ink"
            >
              Sign in
            </Link>
            <Link href="/sign-up" className={cx(BTN, BTN_ACCENT, "w-full")}>
              Get started
            </Link>
          </div>
        </div>
      </dialog>
    </header>
  );
}
