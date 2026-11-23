import { Wordmark } from "@/components/shell/Wordmark";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center px-4 py-10 sm:justify-center">
      <div className="w-full max-w-md space-y-6">
        <header className="text-center">
          <Wordmark href="/sign-in" className="text-2xl" />
        </header>
        <main id="main" className="rounded-panel border border-line bg-card p-6 shadow-card sm:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
