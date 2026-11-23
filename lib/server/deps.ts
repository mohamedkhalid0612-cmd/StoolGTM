/** Per-request dependencies (current user + store). Tests replace them with `setDeps`. */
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
  if (override) return override;
  // Loaded lazily so unit tests never import next/headers or the Supabase clients.
  const { realDeps } = await import("./supabase-store");
  return realDeps();
}
