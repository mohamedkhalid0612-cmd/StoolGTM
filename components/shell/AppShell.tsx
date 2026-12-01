"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Building2, FileUp, House, ListChecks, LogOut, Menu, Pause, Plus, Search, Tag, Target, Users, X, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { signOut } from "@/lib/ui/auth";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/States";
import { useSession } from "./SessionProvider";
import { Wordmark } from "./Wordmark";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

// Screens through M4d, in workflow order (ICP → Offers → Discover, as the ICP stepper). Later milestones add Approvals, Audit log and Usage.
const NAV: NavItem[] = [
  { href: "/dashboard", label: "Home", icon: House },
  { href: "/icp", label: "ICP", icon: Target },
  { href: "/offers", label: "Offers", icon: Tag },
  { href: "/discover", label: "Discover", icon: Search },
  { href: "/import", label: "Import", icon: FileUp },
  { href: "/companies", label: "Companies", icon: Building2 },
  { href: "/holds", label: "Holds", icon: Pause },
  { href: "/lists", label: "Lists", icon: ListChecks },
  { href: "/members", label: "Members", icon: Users, adminOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { state, me, isAdmin } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  // Users without an organization finish setup first.
  useEffect(() => {
    if (state.status === "no-org") router.replace("/onboarding");
  }, [state.status, router]);

  // Escape closes the mobile menu and returns focus to its button.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!me) return <LoadingState label="Opening setup…" className="min-h-screen justify-center" />;

  const items = NAV.filter((i) => !i.adminOnly || isAdmin);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      // Hard navigation clears every cached screen from the signed-out session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/sign-in";
    }
  }

  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            onClick={() => setOpen(false)}
            className={cx(
              "flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium no-underline transition-colors",
              active ? "bg-primary text-white hover:text-white" : "text-ink hover:bg-primary/5 hover:text-primary",
            )}
          >
            <item.icon aria-hidden className="size-[1.125rem] shrink-0" />
            {item.label}
            {active ? <span aria-hidden className="ml-auto size-1.5 rounded-full bg-accent" /> : null}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[16rem_1fr]">
      <nav aria-label="Skip links" className="contents">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-white"
        >
          Skip to main content
        </a>
      </nav>

      {/* Desktop and tablet sidebar */}
      <aside className="hidden border-r border-line bg-card md:sticky md:top-0 md:flex md:h-screen md:flex-col md:gap-6 md:overflow-y-auto md:p-4">
        <div className="flex h-11 items-center px-3">
          <Wordmark />
        </div>
        {nav}
        <div className="mt-auto space-y-3 rounded-panel bg-tint p-3">
          <AccountBlock orgName={me.org.name} email={me.user.email} roles={me.roles} />
          <Button variant="secondary" className="w-full" onClick={handleSignOut} loading={signingOut}>
            <LogOut aria-hidden className="size-4" />
            Sign out
          </Button>
        </div>
      </aside>

      <div className="min-w-0">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-card md:hidden">
          <div className="flex items-center justify-between px-4 py-2">
            <Wordmark />
            <Button
              ref={menuButton}
              variant="ghost"
              aria-expanded={open}
              aria-controls="mobile-menu"
              onClick={() => setOpen((v) => !v)}
              className="px-3"
            >
              {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
              <span>{open ? "Close menu" : "Menu"}</span>
            </Button>
          </div>
          {open ? (
            <div id="mobile-menu" className="space-y-4 border-t border-line p-4">
              {nav}
              <div className="space-y-3 border-t border-line pt-4">
                <AccountBlock orgName={me.org.name} email={me.user.email} roles={me.roles} />
                <Button variant="secondary" className="w-full" onClick={handleSignOut} loading={signingOut}>
                  <LogOut aria-hidden className="size-4" />
                  Sign out
                </Button>
              </div>
            </div>
          ) : null}
        </header>

        {/* Desktop and tablet top bar */}
        <header className="sticky top-0 z-20 hidden min-h-17 items-center justify-end gap-3 border-b border-line bg-card/95 px-6 backdrop-blur md:flex lg:px-8">
          <Link
            href="/import"
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-accent bg-accent px-4 text-sm font-semibold text-primary no-underline transition-colors hover:border-accent-hover hover:bg-accent-hover hover:text-primary"
          >
            <Plus aria-hidden className="size-4" />
            Add companies
          </Link>
          <span
            aria-hidden
            title={me.user.email}
            className="flex size-10 items-center justify-center rounded-full bg-lime-soft text-sm font-bold text-primary uppercase"
          >
            {me.user.email.slice(0, 2)}
          </span>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}

function AccountBlock({ orgName, email, roles }: { orgName: string; email: string; roles: string[] }) {
  return (
    <div className="space-y-0.5 px-1 text-sm">
      <p className="font-medium text-ink">{orgName}</p>
      <p className="text-muted-aa">{email}</p>
      <p className="text-muted-aa capitalize">Role: {roles.join(", ")}</p>
    </div>
  );
}
