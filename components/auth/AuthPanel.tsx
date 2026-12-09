"use client";

import { usePathname } from "next/navigation";
import { Link2 } from "lucide-react";
import { ResultChip } from "@/components/landing/parts";
import { MARK } from "./styles";

const STEPS = [
  { title: "Create your organization", text: "You become its admin and can invite your team." },
  { title: "We read your website", text: "Your ICP is drafted from it. No long form to fill in." },
  { title: "Add companies and review", text: "Import or discover companies, then check the evidence." },
];

/** White card on the gradient (the sample finding and the steps): lifted with a soft ink shadow. */
const LIFTED = "rounded-card bg-surface text-ink shadow-[0_24px_50px_-24px_color-mix(in_srgb,var(--p-ink)_70%,transparent)]";

/**
 * Brand panel beside the sign-in and sign-up forms (wide screens only; CR-012 sign-in board, choices B1, H1, K1, S1, T1). It is the
 * insight gradient with grain and a glass pill. Sign-up shows what happens next in one white card of numbered steps; sign-in
 * shows a sample finding: the invented company Fernhollow Foods, "3 of 4 criteria met", one quote with its link and a "Met" chip,
 * no 0-100 number (Landing choices N1 and F1). The words of the pill and the headlines are today's.
 */
export function AuthPanel() {
  const signUp = usePathname() === "/sign-up";
  return (
    <aside aria-label={signUp ? "What happens next" : "About StoolGTM"} className="hidden min-w-0 p-4 lg:flex">
      <div className="on-dark bg-insight grain relative flex flex-1 flex-col justify-between gap-10 rounded-card p-10 text-on-insight xl:p-12">
        <div className="flex max-w-[560px] flex-col gap-5">
          <p className="m-0 inline-flex h-8 items-center gap-1.5 self-start rounded-[10px] border border-on-insight/28 bg-on-insight/14 px-3 text-[13px] font-semibold text-on-insight backdrop-blur-[8px]">
            {signUp ? "Set up in minutes" : "Research-first prospecting"}
          </p>
          <p className="m-0 text-4xl leading-[1.08] font-medium tracking-[-0.035em] text-on-insight xl:text-[2.75rem]">
            {signUp ? (
              <>
                From your website to <span className={MARK}>researched</span> prospects.
              </>
            ) : (
              <>
                Every finding has a <span className={MARK}>source</span>.
              </>
            )}
          </p>
          {signUp ? null : (
            <p className="m-0 max-w-[460px] text-base leading-[1.55] text-on-insight">Fit scores for each criterion, backed by a quote and a link to the page it came from.</p>
          )}
        </div>

        {signUp ? (
          <ol className={`m-0 flex w-[448px] max-w-full list-none flex-col px-6 py-1.5 ${LIFTED}`}>
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex items-start gap-3.5 border-t border-line py-3.5 first:border-t-0">
                <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-on-accent">
                  {i + 1}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <b className="text-[15px] font-semibold">{s.title}</b>
                  <span className="text-sm leading-normal text-ink-muted text-pretty">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <figure className={`m-0 flex w-[448px] max-w-full flex-col gap-3 p-6 ${LIFTED}`}>
            <p className="m-0 flex items-center justify-between gap-3">
              <span className="text-[15px] font-semibold text-brand">Fernhollow Foods</span>
              <span className="inline-flex items-baseline gap-[5px] text-[13.5px] leading-none whitespace-nowrap text-ink-muted">
                <b className="text-[1.75rem] font-medium tracking-[-0.03em] text-brand tabular-nums">3</b>
                of 4 criteria met
              </span>
            </p>
            <blockquote className="m-0 flex flex-col gap-1.5 rounded-[14px] bg-surface-sunken px-3.5 py-3">
              <span className="text-sm leading-normal">“Fernhollow Foods packs chilled ready meals for UK retailers from its site in Shropshire…”</span>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-link">
                <Link2 aria-hidden className="size-3.5 shrink-0" />
                fernhollowfoods.example/about · Industry
              </span>
            </blockquote>
            <ResultChip result="met" className="self-start" />
            <figcaption className="text-xs text-ink-muted">Sample data</figcaption>
          </figure>
        )}
      </div>
    </aside>
  );
}
