import { SessionProvider } from "@/components/shell/SessionProvider";

// Everything below needs the signed-in user's session, which is only known in the browser (Supabase cookie session
// read through GET /api/me). The provider therefore shows a loading state first and does not prerender its children,
// so these routes opt out of instant-navigation validation (Next.js: "Ensuring instant navigations").
export const instant = false;

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
