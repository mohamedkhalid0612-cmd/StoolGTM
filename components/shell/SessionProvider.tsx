"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { MeResponse } from "@/lib/contracts/org";
import { api, ApiClientError, setUnauthenticatedHandler } from "@/lib/ui/api";
import { LogOut } from "lucide-react";
import { signOut } from "@/lib/ui/auth";
import { can } from "@/lib/ui/permissions";
import { ErrorState } from "@/components/ui/States";
import { Wordmark } from "./Wordmark";

type State =
  | { status: "loading" }
  | { status: "ready"; me: MeResponse }
  | { status: "no-org" }
  | { status: "error"; message: string };

export interface Session {
  state: State;
  me: MeResponse | null;
  isAdmin: boolean;
  /** Re-read /api/me (after creating an organization, for example). */
  refresh: () => Promise<void>;
}

/** Exported for markup tests only (components/shell/shell.test.tsx); pages use useSession(). */
export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}

/**
 * Asks GET /api/me who the user is. 401 means sign in again (a hard navigation clears every cached screen,
 * so nothing from the old session stays on screen); ORG_NOT_FOUND means the user still has to create an organization.
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  // A session only "ended" if we had one. A first visit with no session goes to plain sign-in, without the notice.
  const hadSession = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const me = await api.me();
      hadSession.current = true;
      setState({ status: "ready", me });
    } catch (e) {
      if (e instanceof ApiClientError && e.code === "ORG_NOT_FOUND") setState({ status: "no-org" });
      else if (e instanceof ApiClientError && e.status === 401) return; // handler below redirects
      else setState({ status: "error", message: e instanceof Error ? e.message : "Something went wrong." });
    }
  }, []);

  useEffect(() => {
    setUnauthenticatedHandler(() => {
      // Deliberate hard navigation: clears every cached screen from the expired session.
      window.location.href = hadSession.current ? "/sign-in?expired=1" : "/sign-in";
    });
    // Loading the session on mount is the purpose of this effect; setState happens after an await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return () => setUnauthenticatedHandler(null);
  }, [refresh]);

  const value = useMemo<Session>(
    () => ({
      state,
      me: state.status === "ready" ? state.me : null,
      isAdmin: state.status === "ready" && can(state.me.roles, "admin"),
      refresh,
    }),
    [state, refresh],
  );

  if (state.status === "loading") return <WorkspaceLoading />;
  if (state.status === "error") return <WorkspaceError message={state.message} onRetry={() => void refresh()} />;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/**
 * While your account details load (shell board row 10, L1): the logo and grey placeholder cards, so the wait already looks
 * like the app. Nothing about you, your organisation or your pages shows until the details arrive.
 */
function WorkspaceLoading() {
  return (
    <div className="min-h-screen">
      <div className="mx-auto flex h-17 w-full max-w-[90rem] items-center px-4 sm:px-6 lg:px-8">
        <Wordmark />
      </div>
      <main className="mx-auto w-full max-w-[90rem] px-4 pt-4 sm:px-6 lg:px-8 lg:pt-6">
        <p role="status" className="text-sm text-ink-muted">
          Loading your workspace…
        </p>
        <div aria-hidden className="mt-4 grid gap-4 md:grid-cols-12">
          <div className="h-10 w-48 animate-pulse rounded-control bg-surface-sunken md:col-span-12" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-card bg-surface/70 md:col-span-6 xl:col-span-3" />
          ))}
          <div className="h-72 animate-pulse rounded-card bg-surface/70 md:col-span-12 xl:col-span-8" />
          <div className="h-72 animate-pulse rounded-card bg-surface/70 md:col-span-12 xl:col-span-4" />
        </div>
      </main>
    </div>
  );
}

/**
 * Your details could not be loaded (shell board row 11, E1): the reason and Try again, plus the logo and Sign out, so
 * nobody is stuck.
 */
function WorkspaceError({ message, onRetry }: { message: string; onRetry: () => void }) {
  async function handleSignOut() {
    try {
      await signOut();
    } finally {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/sign-in";
    }
  }
  return (
    <div className="min-h-screen">
      <div className="mx-auto flex h-17 w-full max-w-[90rem] items-center px-4 sm:px-6 lg:px-8">
        <Wordmark />
      </div>
      <main className="mx-auto max-w-lg space-y-4 px-4 pt-10">
        <ErrorState message={message} onRetry={onRetry} />
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-brand hover:border-brand"
        >
          <LogOut aria-hidden className="size-4" />
          Sign out
        </button>
      </main>
    </div>
  );
}
