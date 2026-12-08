"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Menu } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { signOut } from "@/lib/ui/auth";
import { LoadingState } from "@/components/ui/States";
import { useSession } from "./SessionProvider";
import { Wordmark } from "./Wordmark";
import { AccountMenu } from "./AccountMenu";
import { MenuSheet } from "./MenuSheet";
import { isActive, navFor } from "./nav";

/**
 * The signed-in app frame (CR-012 shell board): a sticky top bar instead of the sidebar. From 1,280 px: logo, the pages
 * as pills (the dark pill marks the current page and slides to the next one), and your initials. From 768 px to 1,279 px:
 * logo, initials and a Menu button. Below 768 px: logo and the Menu button (your account is in the Menu). Once the page
 * scrolls, a thin line and a soft shadow appear under the bar. Page content is up to 1,440 px wide.
 * Search and the notifications bell come with their own PRs (they need routes that are not built yet).
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { state, me, isAdmin } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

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

  if (!me) return <LoadingState label="Opening setup…" className="min-h-screen justify-center" />;

  const items = navFor(isAdmin);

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
          scrolled ? "shadow-[0_1px_0_var(--p-line),0_10px_24px_-18px_rgb(17_38_42/0.35)]" : "",
        )}
      >
        <div className="mx-auto flex h-17 w-full max-w-[90rem] items-center gap-2.5 px-4 sm:px-6 lg:px-8">
          <Wordmark className="shrink-0" />

          <nav aria-label="Main" className="ml-5 hidden items-center gap-0.5 xl:flex">
            {items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "relative inline-flex h-11 items-center rounded-[12px] px-3.5 text-[14.5px] font-medium whitespace-nowrap no-underline",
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
            <div className="hidden md:block">
              <AccountMenu orgName={me.org.name} email={me.user.email} roles={me.roles} isAdmin={isAdmin} signingOut={signingOut} onSignOut={handleSignOut} />
            </div>
            <button
              ref={menuButton}
              type="button"
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
              onClick={() => setMenuOpen(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-line-strong xl:hidden"
            >
              <Menu aria-hidden className="size-4" />
              Menu
            </button>
          </div>
        </div>
      </header>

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
        {children}
      </main>
    </div>
  );
}
