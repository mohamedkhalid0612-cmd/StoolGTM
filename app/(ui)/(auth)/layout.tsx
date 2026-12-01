import { Wordmark } from "@/components/shell/Wordmark";
import { AuthPanel } from "@/components/auth/AuthPanel";

/** Split layout (approved UI preview 2026-11-30): form on the left, brand panel on the right from the lg breakpoint. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-background">
      <div className="flex min-w-0 flex-1 flex-col px-4 py-5 sm:px-12 sm:py-8">
        <header>
          <Wordmark href="/" />
        </header>
        <main id="main" className="flex flex-1 items-center justify-center py-10 sm:py-12">
          <div className="w-full max-w-100">{children}</div>
        </main>
        <p className="hidden text-[13px] text-muted-aa lg:block">Nothing is ever sent without a person approving it.</p>
        <aside aria-label="About StoolGTM" className="flex flex-col gap-1.5 rounded-[1.125rem] bg-primary p-4.5 text-white lg:hidden">
          <p className="font-semibold">
            Every finding has a <span className="text-accent">source</span>.
          </p>
          <p className="text-[13px] leading-normal text-white/80">Nothing is ever sent without a person approving it.</p>
        </aside>
      </div>
      <AuthPanel />
    </div>
  );
}
