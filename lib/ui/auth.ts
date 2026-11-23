/**
 * Sign-in, sign-up and sign-out through Supabase Auth (passwords never touch our own code: NFR-SEC-6).
 * In UI mock mode (NEXT_PUBLIC_UI_MOCK=1) no Supabase call is made.
 */
import { getSupabase } from "@/lib/ui/supabase";
import { isMockMode, mockDb, saveMockDb } from "@/lib/ui/mocks/state";

export type SignUpResult = { status: "signed-in" } | { status: "confirm-email" };

export async function signIn(email: string, password: string): Promise<void> {
  if (isMockMode()) {
    mockDb.signedIn = true;
    saveMockDb();
    return;
  }
  const { error } = await getSupabase().auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendlyAuthError(error.message));
}

export async function signUp(email: string, password: string): Promise<SignUpResult> {
  if (isMockMode()) {
    mockDb.signedIn = true;
    mockDb.hasOrg = false;
    mockDb.user = { id: "u_new", email };
    saveMockDb();
    return { status: "signed-in" };
  }
  const { data, error } = await getSupabase().auth.signUp({ email, password });
  if (error) throw new Error(friendlyAuthError(error.message));
  return data.session ? { status: "signed-in" } : { status: "confirm-email" };
}

export async function signOut(): Promise<void> {
  if (isMockMode()) {
    mockDb.signedIn = false;
    saveMockDb();
    return;
  }
  await getSupabase().auth.signOut();
}

/** Plain-English messages for Supabase Auth errors. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login")) return "That email and password do not match. Check them and try again.";
  if (m.includes("email address") && m.includes("invalid")) return "That email address is not accepted. Use a real-looking address on a normal domain, not example.com.";
  if (m.includes("already registered")) return "That email already has an account. Try signing in instead.";
  if (m.includes("password")) return "Choose a stronger password: at least 8 characters.";
  if (m.includes("email rate limit")) return "The sign-up email limit was reached. Wait an hour, or ask the admin to turn off email confirmation for development.";
  if (m.includes("rate") || m.includes("too many")) return "Too many attempts. Please wait a minute and try again.";
  if (m.includes("fetch") || m.includes("network")) return "We could not reach the server. Check your connection and try again.";
  return "We could not complete that. Please try again.";
}
