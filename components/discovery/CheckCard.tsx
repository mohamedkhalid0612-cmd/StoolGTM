"use client";

import { Mail } from "lucide-react";
import { SHORTLIST_NOTICE } from "@/lib/contracts/discovery";
import { ActionButton } from "./ActionButton";
import { DCard, BlockTitle, CardTitle } from "./DCard";

/**
 * "Check these companies" (Find companies board): the dark pill with how many companies are on the shortlist, the strength line, what the homepage check did,
 * the notice, and (admins) the "Check who can be reached" tile. The check reads each company's own pages for a contact page, email or phone and removes those
 * with none; it is not a new search, and a company can be brought back. While it runs the button spins and a status line says what is happening
 * (choice W1: "Reading each company's own site, one at a time. This can take a few minutes.", without the provider's name or plan limit).
 */
export function CheckCard({
  pill,
  strength,
  homepage,
  isAdmin,
  busy,
  onCheck,
}: {
  pill: string;
  strength: string;
  homepage: string;
  isAdmin: boolean;
  busy: boolean;
  onCheck: () => void;
}) {
  return (
    <DCard labelledBy="check-h" className="gap-3">
      <span className="inline-flex min-h-7 items-center self-start rounded-full bg-brand px-3 text-[12.5px] font-semibold text-on-brand">{pill}</span>
      <CardTitle id="check-h">Check these companies</CardTitle>
      <p className="m-0 text-sm leading-[1.55] font-semibold text-pretty">{strength}</p>
      {homepage ? <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">{homepage}</p> : null}
      <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">{SHORTLIST_NOTICE}</p>
      {isAdmin ? (
        <div className="mt-auto flex items-start gap-3.5 rounded-[18px] bg-surface-sunken p-4">
          <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-brand">
            <Mail className="size-5" strokeWidth={1.8} />
          </span>
          <div className="flex min-w-0 flex-col items-start gap-2">
            <BlockTitle>Check who can be reached</BlockTitle>
            <p className="m-0 text-sm leading-normal text-pretty text-ink-muted">
              Reads each company&apos;s own pages for a contact page, email or phone and removes those with none. No new search. You can bring a company back.
            </p>
            <ActionButton icon={Mail} loading={busy} onClick={onCheck}>
              {busy ? "Checking contact routes…" : "Check contact routes"}
            </ActionButton>
            {busy ? (
              <span role="status" className="flex w-full flex-col gap-1.5">
                <span aria-hidden className="relative block h-1.5 w-full max-w-80 overflow-hidden rounded-full bg-surface shadow-[inset_0_0_0_1px_var(--p-line)]">
                  <span className="absolute inset-y-0 w-1/3 animate-[reach-slide_1.2s_ease-in-out_infinite] rounded-full bg-chart-2" />
                </span>
                <span className="text-xs leading-snug text-ink-muted">Reading each company&apos;s own site, one at a time. This can take a few minutes.</span>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </DCard>
  );
}
