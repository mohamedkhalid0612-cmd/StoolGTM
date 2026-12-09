/** The heading block of a sign-in or create-account page: 40 px title (32 px on phones) and the intro line. */
export function AuthHead({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <header className="flex flex-col gap-2.5">
      <h1 className="m-0 text-[2rem] leading-[1.08] font-medium tracking-[-0.03em] text-ink sm:text-[2.5rem]">{title}</h1>
      <p className="m-0 text-base leading-[1.55] text-ink-muted text-pretty">{children}</p>
    </header>
  );
}
