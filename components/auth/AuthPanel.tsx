"use client";

import { usePathname } from "next/navigation";
import { Link2 } from "lucide-react";

const STEPS = [
  { title: "Create your organization", text: "You become its admin and can invite your team." },
  { title: "We read your website", text: "Your ICP is drafted from it. No long form to fill in." },
  { title: "Add companies and review", text: "Import or discover companies, then check the evidence." },
];

/** Brand panel beside the sign-in and sign-up forms (wide screens only). Sign-up shows what happens next; sign-in shows a sample finding. */
export function AuthPanel() {
  const signUp = usePathname() === "/sign-up";
  return (
    <aside aria-label={signUp ? "What happens next" : "About StoolGTM"} className="hidden min-w-0 flex-1 p-4 lg:flex">
      <div className="relative flex flex-1 flex-col justify-between gap-10 overflow-hidden rounded-[1.75rem] bg-primary p-10 text-white xl:p-14">
        <span aria-hidden className="absolute -top-24 -right-24 size-90 rounded-full border-[3.75rem] border-white/5" />
        <div className="relative flex flex-col gap-4">
          <p className="self-start rounded-full bg-accent/15 px-3 py-1.5 text-[13px] font-semibold text-accent">
            {signUp ? "Set up in minutes" : "Research-first prospecting"}
          </p>
          <p className="max-w-md text-4xl leading-[1.05] font-semibold tracking-[-0.035em] xl:text-[2.75rem]">
            {signUp ? (
              <>
                From your website to <span className="text-accent">researched</span> prospects.
              </>
            ) : (
              <>
                Every finding has a <span className="text-accent">source</span>.
              </>
            )}
          </p>
          {signUp ? null : (
            <p className="max-w-md text-base leading-relaxed text-white/80">Fit scores for each criterion, backed by a quote and a link to the page it came from.</p>
          )}
        </div>

        {signUp ? (
          <ol className="relative flex max-w-md flex-col gap-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex items-start gap-3.5 rounded-2xl bg-white/5 p-4">
                <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-primary">
                  {i + 1}
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[15px] font-semibold">{s.title}</span>
                  <span className="text-sm leading-normal text-white/80">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <figure className="relative m-0 flex max-w-md flex-col gap-3 rounded-[1.125rem] bg-card p-5 text-ink shadow-[0_24px_50px_-24px_rgb(0_0_0/0.45)]">
            <p className="flex items-center justify-between gap-3">
              <span className="text-[15px] font-semibold text-primary">Northwind Freight</span>
              <span className="text-[1.625rem] font-semibold tracking-[-0.03em] text-primary">
                88<span className="text-[13px] text-muted-aa">/100</span>
              </span>
            </p>
            <blockquote className="m-0 flex flex-col gap-1 rounded-xl bg-background p-3">
              <span className="text-[13px] leading-normal">“We manage 240+ trucks across three regions.”</span>
              <span className="flex items-center gap-1 text-xs font-semibold text-secondary">
                <Link2 aria-hidden className="size-3.5" />
                northwind-freight.com/about · Fleet size
              </span>
            </blockquote>
            <p className="self-start rounded-full bg-lime-soft px-2.5 py-1 text-xs font-semibold text-primary">Met</p>
            <figcaption className="text-[11px] text-muted-aa">Sample data</figcaption>
          </figure>
        )}
      </div>
    </aside>
  );
}
