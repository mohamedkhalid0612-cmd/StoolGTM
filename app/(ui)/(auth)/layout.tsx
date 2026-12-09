import { Wordmark } from "@/components/shell/Wordmark";
import { AuthPanel } from "@/components/auth/AuthPanel";
import { MARK_SM } from "@/components/auth/styles";

/**
 * Split layout (CR-012 sign-in board; B1, P1): form on the left, brand panel on the right from the lg breakpoint, half and half.
 * Below that the form comes first and the panel shrinks to a small gradient card under it with today's two lines.
 * The small card uses only the darker gradient colours: white text on the light corner would be 2.01:1.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-2">
      <div className="flex min-h-screen min-w-0 flex-col px-4 sm:px-12 lg:pt-6 lg:pb-7">
        <header className="flex h-16 shrink-0 items-center lg:h-auto">
          <Wordmark href="/" className="min-h-11 text-[1.0625rem] lg:text-xl" />
        </header>
        <main id="main" className="flex flex-1 items-center justify-center pt-6 pb-8 lg:py-8">
          <div className="flex w-full max-w-100 flex-col gap-6 lg:gap-7">{children}</div>
        </main>
        <footer className="hidden lg:block">
          <p className="m-0 text-[13px] text-ink-muted">Nothing is ever sent without a person approving it.</p>
        </footer>
        <aside
          aria-label="About StoolGTM"
          className="on-dark grain mb-5 flex flex-col gap-1.5 rounded-card bg-[linear-gradient(150deg,var(--p-insight-1),var(--p-insight-2))] px-5 py-[18px] text-on-insight lg:hidden"
        >
          <p className="m-0 text-base font-semibold text-on-insight">
            Every finding has a <span className={MARK_SM}>source</span>.
          </p>
          <p className="m-0 text-[13.5px] leading-normal text-on-insight">Nothing is ever sent without a person approving it.</p>
        </aside>
      </div>
      <AuthPanel />
    </div>
  );
}
