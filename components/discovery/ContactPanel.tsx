"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Globe, Mail, Phone, type LucideIcon } from "lucide-react";
import type { ContactSummary } from "@/lib/ui/discovery";
import { contactPanelNote } from "@/lib/ui/discover-cr012";
import { cx } from "@/lib/ui/cx";
import { DCard, CardTitle } from "./DCard";
import { Chip } from "./Chip";

const ICON: Record<string, LucideIcon> = { email: Mail, phone: Phone, "contact page": Globe };

/**
 * "Companies that can be contacted" (Find companies board): the companies with a confirmed contact route, in their own card beside the shortlist, with how many
 * there are. The routes are kinds only ("email", "phone", "contact page"): the server never stores the address or number itself. A Laya number, when present,
 * is a model estimate shown for information.
 *
 * - From 1,280 px the card stays below the top bar while the shortlist scrolls (4.25 rem bar + 1 rem gap), and its list scrolls inside it.
 * - A soft fade at the bottom of the list shows only while more companies are below it. It goes once the list is scrolled to the end, so the last company reads
 *   at full contrast.
 * - `bringBack` says whether an admin can still bring companies back (choice T1): only then does the note say "(you can bring them back below)".
 */
export function ContactPanel({ summary, total, bringBack }: { summary: ContactSummary; total: number; bringBack: boolean }) {
  const n = summary.reachable.length;
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = list.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const frame = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [measure, n]);
  return (
    <DCard as="aside" labelledBy="contact-h" className="max-h-[70vh] flex-none gap-3 overflow-hidden xl:sticky xl:top-[5.25rem] xl:max-h-[calc(100vh-6.25rem)]">
      <span className="inline-flex min-h-7 items-center gap-1.5 self-start rounded-full bg-brand px-3 text-[12.5px] font-semibold text-on-brand">
        <Check aria-hidden className="size-3.5" strokeWidth={2.4} />
        {n} of {total} can be contacted
      </span>
      <CardTitle id="contact-h">Companies that can be contacted</CardTitle>
      <p className="m-0 text-[13px] leading-normal text-pretty text-ink-muted">{contactPanelNote(summary.removed, summary.unconfirmed, bringBack)}</p>
      {n === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No company on the list has a confirmed contact route yet.</p>
      ) : (
        <div className="relative -mx-1 flex min-h-0 flex-1 flex-col overflow-hidden px-1">
          <ul
            ref={list}
            aria-label="Companies that can be contacted"
            tabIndex={0}
            onScroll={measure}
            className="m-0 flex min-h-0 flex-1 list-none flex-col gap-2.5 overflow-y-auto overscroll-contain p-0.5"
          >
            {summary.reachable.map((c) => (
              <li key={c.id} className="flex min-w-0 shrink-0 flex-col gap-[5px] rounded-2xl bg-surface-sunken px-3.5 py-3">
                <b className="truncate text-sm font-semibold">{c.name}</b>
                <span className="truncate text-[12.5px] text-ink-muted">{c.domain}</span>
                <span className="flex flex-wrap gap-1.5">
                  {c.routes.split(", ").map((r) => (
                    <Chip key={r} tone="accent" icon={ICON[r] ?? Globe} className="gap-[5px] pr-[9px] pl-[7px]">
                      {r}
                    </Chip>
                  ))}
                  {c.viaLlms ? <Chip tone="neutral" className="bg-surface text-xs font-medium shadow-[inset_0_0_0_1px_var(--p-line)]">from their llms.txt</Chip> : null}
                </span>
                {c.laya ? <span className="text-xs text-ink-muted">{c.laya.charAt(0).toUpperCase() + c.laya.slice(1)}</span> : null}
              </li>
            ))}
          </ul>
          <div aria-hidden className={cx("pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-[linear-gradient(180deg,transparent,var(--p-surface))] transition-opacity", more ? "opacity-100" : "opacity-0")} />
        </div>
      )}
    </DCard>
  );
}
