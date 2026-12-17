/** Per-request dependencies (current user + store). Tests replace them with `setDeps`. */
import { autopilotActive, autopilotAuditStore } from "./actor";
import type { AuthUser, Store } from "./store";

export interface Deps {
  currentUser(): Promise<AuthUser | null>;
  store: Store;
}

let override: Deps | null = null;

export function setDeps(d: Deps | null): void {
  override = d;
}

export async function getDeps(): Promise<Deps> {
  const deps = await resolveDeps();
  // While the Autopilot acts (lib/server/actor.ts), its audit rows carry actor_kind; for everyone else this is the same object as before.
  return autopilotActive() ? { ...deps, store: autopilotAuditStore(deps.store) } : deps;
}

async function resolveDeps(): Promise<Deps> {
  if (override) return override;
  // Loaded lazily so unit tests never import next/headers or the Supabase clients.
  const { realDeps } = await import("./supabase-store");
  return realDeps();
}
