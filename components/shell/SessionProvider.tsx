"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { MeResponse } from "@/lib/contracts/org";
import { api, ApiClientError, setUnauthenticatedHandler } from "@/lib/ui/api";
import { ErrorState, LoadingState } from "@/components/ui/States";

type State =
  | { status: "loading" }
  | { status: "ready"; me: MeResponse }
  | { status: "no-org" }
  | { status: "error"; message: string };

interface Session {
  state: State;
  me: MeResponse | null;
  isAdmin: boolean;
  /** Re-read /api/me (after creating an organization, for example). */
  refresh: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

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
      isAdmin: state.status === "ready" && state.me.roles.includes("admin"),
      refresh,
    }),
    [state, refresh],
  );

  if (state.status === "loading") return <LoadingState label="Loading your workspace…" className="min-h-screen justify-center" />;
  if (state.status === "error") {
    return (
      <main className="mx-auto max-w-lg p-6">
        <ErrorState message={state.message} onRetry={() => void refresh()} />
      </main>
    );
  }
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
