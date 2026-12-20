import { AppShell } from "@/components/shell/AppShell";

// The parent SessionProvider renders its loading shell before mounting this layout.
export const instant = false;

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
