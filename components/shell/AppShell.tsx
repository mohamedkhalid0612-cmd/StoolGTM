"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Menu, Search } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { signOut } from "@/lib/ui/auth";
import { isSearchShortcut } from "@/lib/ui/shell-search";
import { IconButton } from "@/components/ui/IconButton";
import { LoadingState } from "@/components/ui/States";
import { useSession } from "./SessionProvider";
import { Wordmark } from "./Wordmark";
import { AccountMenu } from "./AccountMenu";
import { CapBanner } from "@/components/usage/CapBanner";
import { MenuSheet } from "./MenuSheet";
import { NotificationsBell } from "./NotificationsBell";
import { SearchDialog } from "./SearchDialog";
import { isActive, navFor } from "./nav";

/**
 * The signed-in app frame (CR-012 shell board): a sticky top bar instead of the sidebar. From 1,280 px: logo, the pages
 * as pills (the dark pill marks the current page and slides to the next one), search, the notifications bell and your
 * initials. From 768 px to 1,279 px: logo, search, bell, initials and a Menu button. Below 768 px: logo, search, bell and
 * the Menu button (your account is in the Menu). Once the page scrolls, a thin line and a soft shadow appear under the bar.
 * Page content is up to 1,440 px wide.
 *
 * Search opens from its button and from Ctrl + K / ⌘ K on any page (companies and the pages this person can open); the
 * bell lists what happened in the last 30 days. See SearchDialog and NotificationsBell.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { state, me } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);

  // Users without an organization finish setup first.
  useEffect(() => {
    if (state.status === "no-org") router.replace("/onboarding");
  }, [state.status, router]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Ctrl + K (Windows) or ⌘ K (Mac) opens search on any page, unless another dialog is already open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e) || e.defaultPrevented) return;
      e.preventDefault(); // the browser's own Ctrl + K (address bar search) must not also run
      if (!document.querySelector("dialog[open]")) setSearchOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (!me) return <LoadingState label="Opening setup…" className="min-h-screen justify-center" />;

  const items = navFor(me.roles);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      // Hard navigation clears every cached screen from the signed-out session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/sign-in";
    }
  }

  function closeMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  return (
    <div className="min-h-screen">
      <nav aria-label="Skip links" className="contents">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:text-on-brand"
        >
          Skip to main content
        </a>
      </nav>

      <header
        className={cx(
          "sticky top-0 z-30 bg-canvas/85 backdrop-blur transition-shadow",
          scrolled ? "shadow-[0_1px_0_var(--p-line),0_10px_24px_-16px_color-mix(in_srgb,var(--p-ink)_45%,transparent)]" : "",
        )}
      >
        <div className="mx-auto flex h-16 w-full max-w-[90rem] items-center gap-2.5 px-3.5 md:h-18 md:px-6">
          <Wordmark className="shrink-0" />

          <nav aria-label="Main" className="ml-3 hidden items-center gap-0 xl:flex 2xl:ml-[22px] 2xl:gap-0.5">
            {items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    // From 1280 px the thirteen pills of an Admin (Campaigns, CR-015 phase C; the LinkedIn queue, CR-016 phase E2) need the tighter padding and a 13.5 px label to leave room for search, the bell and the account button; from 1536 px the original spacing returns.
                    "relative inline-flex h-11 items-center rounded-[12px] px-[7px] text-[13.5px] font-medium whitespace-nowrap no-underline 2xl:px-3.5 2xl:text-[14.5px]",
                    active ? "text-on-nav-active hover:text-on-nav-active" : "text-ink hover:bg-surface/70 hover:text-ink",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="nav-active-pill"
                      aria-hidden
                      className="pill-active absolute inset-0 rounded-[12px]"
                      transition={{ duration: 0.25, ease: "easeOut" }}
                    />
                  ) : null}
                  <span className="relative">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <IconButton
              ref={searchButton}
              label="Search"
              icon={Search}
              aria-haspopup="dialog"
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setSearchOpen(true)}
            />
            <NotificationsBell />
            <div className="hidden md:block">
              <AccountMenu orgName={me.org.name} email={me.user.email} roles={me.roles} signingOut={signingOut} onSignOut={handleSignOut} />
            </div>
            <div className="xl:hidden">
              <button
                ref={menuButton}
                type="button"
                aria-label="Menu"
                aria-expanded={menuOpen}
                aria-haspopup="dialog"
                onClick={() => setMenuOpen(true)}
                className={cx(
                  "inline-flex size-11 items-center justify-center gap-1.5 rounded-full border border-line bg-surface text-ink transition-colors hover:bg-surface-sunken",
                  "md:w-auto md:border-0 md:bg-surface-sunken md:px-4 md:text-sm md:font-medium md:hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]",
                  "md:aria-expanded:bg-nav-active md:aria-expanded:text-on-nav-active",
                )}
              >
                <Menu aria-hidden className="size-[18px] md:size-4" strokeWidth={1.8} />
                <span className="hidden md:inline">Menu</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} returnFocusRef={searchButton} pages={items} />

      <MenuSheet
        open={menuOpen}
        onClose={closeMenu}
        items={items}
        pathname={pathname}
        orgName={me.org.name}
        email={me.user.email}
        roles={me.roles}
        signingOut={signingOut}
        onSignOut={handleSignOut}
      />

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[90rem] px-4 pt-4 pb-10 sm:px-6 lg:px-8 lg:pt-6">
        <CapBanner />
        {children}
      </main>
    </div>
  );
}
