import { SessionProvider } from "@/components/shell/SessionProvider";

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
