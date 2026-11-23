/**
 * Live-test environment (WS-QA). Credentials come ONLY from process.env, are never printed and are
 * never read from files. When they are absent, live suites skip with a clear message.
 *
 *   NEXT_PUBLIC_SUPABASE_URL              Supabase cloud DEV project URL
 *   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY  publishable (browser) key
 *   SUPABASE_SECRET_KEY                   secret key (server only; used for setup, seeding and cleanup)
 *   APP_BASE_URL                          (route-level suites) running app, e.g. http://localhost:3000
 */
export interface LiveEnv {
  url: string;
  publishable: string;
  secret: string;
}

type Env = Record<string, string | undefined>;

export function readLiveEnv(env: Env = process.env): LiveEnv | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishable = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const secret = env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !publishable || !secret) return null;
  return { url: url.replace(/\/$/, ""), publishable, secret };
}

/** Base URL of the running app for route-level suites, or null. */
export function readAppBase(env: Env = process.env): string | null {
  const v = env.APP_BASE_URL?.trim();
  return v ? v.replace(/\/$/, "") : null;
}

/** Names (never values) of the missing variables. */
export function missingEnvNames(env: Env = process.env): string[] {
  const need = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"];
  return need.filter((n) => !env[n]?.trim());
}

export const live = readLiveEnv();
export const appBase = readAppBase();

/** Why a suite is skipped, or null when it can run. `needsApp` for route-level suites. */
export function skipReason(needsApp: boolean, env: Env = process.env): string | null {
  const missing = missingEnvNames(env);
  if (missing.length) return `live Supabase credentials missing (${missing.join(", ")}); the coordinator runs this suite after merge`;
  if (needsApp && !readAppBase(env)) return "APP_BASE_URL not set (route-level suite needs the running app); the coordinator runs this suite after merge";
  return null;
}

/** Prints one line per skipped suite so a skip is never silent. */
export function announceSkip(suite: string, reason: string | null): void {
  if (reason) console.warn(`[${suite}] SKIPPED: ${reason}`);
}
