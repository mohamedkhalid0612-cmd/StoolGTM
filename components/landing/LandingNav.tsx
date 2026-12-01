"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { Wordmark } from "@/components/shell/Wordmark";
import { PILL, PILL_ACCENT, PILL_SECONDARY } from "./styles";

const LINKS = [
  { href: "#how", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#guardrails", label: "Guardrails" },
  { href: "#faq", label: "FAQ" },
];

/** Sticky landing navigation. Below the lg breakpoint the links move into a disclosure menu (Escape closes it). */
export function LandingNav() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-[4.5rem] w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-8">
        <Wordmark href="/" />
        <nav aria-label="Main" className="hidden items-center gap-8 lg:flex">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="text-[15px] font-medium text-muted-aa no-underline hover:text-primary">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/sign-in" className={`${PILL} ${PILL_SECONDARY} max-sm:hidden`}>
            Sign in
          </Link>
          <Link href="/sign-up" className={`${PILL} ${PILL_ACCENT}`}>
            Get started
          </Link>
          <button
            ref={button}
            type="button"
            aria-expanded={open}
            aria-controls="landing-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
            className={`${PILL} ${PILL_SECONDARY} w-11 px-0! lg:hidden`}
          >
            {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
          </button>
        </div>
      </div>
      {open ? (
        <nav id="landing-menu" aria-label="Main" className="border-t border-line bg-card px-4 py-3 lg:hidden">
          <ul className="mx-auto flex max-w-6xl flex-col">
            {LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-control px-3 font-medium text-ink no-underline hover:bg-primary/5">
                  {l.label}
                </a>
              </li>
            ))}
            <li className="sm:hidden">
              <Link href="/sign-in" className="flex min-h-11 items-center rounded-control px-3 font-medium text-ink no-underline hover:bg-primary/5">
                Sign in
              </Link>
            </li>
          </ul>
        </nav>
      ) : null}
    </header>
  );
}
