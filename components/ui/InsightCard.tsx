"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, Lightbulb } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { formatCount } from "@/lib/ui/chart-geometry";
import { IconButton } from "./IconButton";

/**
 * Insights card (elements board "Insight card · insight 1 of 3 · no autoplay, arrows and segments are buttons"; Home board
 * Insights, choice I1).
 *
 *   <InsightCard items={[{ key: "conflicts", value: 12, heading: "companies need resolution",
 *     body: "Each needs a person: sources disagree, …", link: { href: "/companies?status=NEEDS_RESOLUTION", label: "Review conflicts" } }, …]} />
 *
 * - Dark teal card with layered gradients and grain (`bg-insight grain`), white text, at least 300 px tall (220 px on phones).
 * - Header: the glass "Insights" heading (`titleAs`, h2 by default) and, with more than one item, Previous / Next glass
 *   buttons (they wrap around). Footer: one segment button per item ("Insight 2 of 3"; the shown one is wider, brighter,
 *   `aria-current`, "Insight 1 of 3, shown") and the count "1 / 3". Nothing moves by itself (no autoplay).
 * - One item at a time: big figure (64 px, 48 px on phones), heading line, body (kept narrow so it never sits on the light
 *   glow in the bottom-right corner) and an underlined link with an arrow.
 * - Carousel roles: the card is `aria-roledescription="carousel"` named by the heading; the item is a group
 *   `aria-roledescription="slide"` named "1 of 3", announced politely when it changes.
 * - `state="loading"` shows the heading and two pale blocks; `state="error"` shows "Insights are not available." with
 *   `errorBody`; no items shows "Nothing needs your attention right now." with `emptyBody` (choice I1). The words can be
 *   replaced with `emptyText` / `errorText`.
 */
export interface InsightItem {
  key: string;
  /** The big figure: a number ("12", formatted "1,284") or short text. Left out: no figure. */
  value?: number | string | null;
  /** The line under the figure: "companies need resolution". */
  heading: string;
  body?: React.ReactNode;
  link?: { href: string; label: string };
}

const GLASS = "inline-flex h-8 items-center gap-1.5 self-start rounded-[10px] border border-on-insight/28 bg-on-insight/14 px-3 text-[13px] font-semibold text-on-insight backdrop-blur-[8px]";

export function InsightCard({
  items,
  title = "Insights",
  titleAs: Title = "h2",
  state = "ready",
  emptyText = "Nothing needs your attention right now.",
  emptyBody,
  errorText = "Insights are not available.",
  errorBody,
  className,
}: {
  items: readonly InsightItem[];
  title?: string;
  titleAs?: "h2" | "h3";
  state?: "ready" | "loading" | "error";
  emptyText?: string;
  emptyBody?: React.ReactNode;
  errorText?: string;
  errorBody?: React.ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const [index, setIndex] = useState(0);
  const count = items.length;
  const current = count > 0 ? Math.min(index, count - 1) : 0;
  const item = items[current];
  const message = state === "error" ? { text: errorText, body: errorBody } : count === 0 ? { text: emptyText, body: emptyBody } : null;
  const go = (i: number) => setIndex(((i % count) + count) % count);

  const heading = (
    <Title id={titleId} className={cx(GLASS, "m-0")}>
      <Lightbulb aria-hidden className="size-[15px]" strokeWidth={1.8} />
      {title}
    </Title>
  );

  const shell = cx(
    "on-dark bg-insight grain relative flex min-w-0 flex-1 flex-col gap-3.5 overflow-hidden rounded-card p-5 text-on-insight shadow-card sm:p-6",
    className,
  );

  if (state === "loading") {
    return (
      <section aria-labelledby={titleId} aria-busy="true" className={shell}>
        {heading}
        <span role="status" className="sr-only">
          Loading insights…
        </span>
        <span aria-hidden className="mt-4 block h-14 w-2/5 animate-pulse rounded-xl bg-on-insight/18" />
        <span aria-hidden className="mt-1.5 block h-3.5 w-[85%] animate-pulse rounded-xl bg-on-insight/18" />
      </section>
    );
  }

  if (message || !item) {
    return (
      <section aria-labelledby={titleId} className={shell}>
        {heading}
        <p className="m-0 pt-3.5 text-xl font-[650]">{message?.text ?? emptyText}</p>
        {message?.body ? <p className="m-0 max-w-[300px] text-[13.5px] leading-normal opacity-88">{message.body}</p> : null}
      </section>
    );
  }

  const many = count > 1;
  return (
    <section aria-roledescription="carousel" aria-labelledby={titleId} className={cx(shell, "min-h-[220px] sm:min-h-[300px]")}>
      <div className="flex items-center justify-between gap-3">
        {heading}
        {many ? (
          <span className="flex gap-1.5">
            <IconButton tone="glass" icon={ChevronLeft} label="Previous insight" onClick={() => go(current - 1)} />
            <IconButton tone="glass" icon={ChevronRight} label="Next insight" onClick={() => go(current + 1)} />
          </span>
        ) : null}
      </div>
      <div
        role="group"
        aria-roledescription="slide"
        aria-label={`${current + 1} of ${count}`}
        aria-live="polite"
        className="flex flex-col gap-3.5"
      >
        {item.value != null && item.value !== "" ? (
          <b className="mt-2.5 block text-[48px] leading-none font-normal tracking-[-0.04em] tabular-nums sm:text-[64px]">
            {typeof item.value === "number" ? formatCount(item.value) : item.value}
          </b>
        ) : null}
        <p className="m-0 text-[17px] font-[650]">{item.heading}</p>
        {item.body ? <p className="m-0 max-w-[300px] text-[13.5px] leading-normal opacity-88">{item.body}</p> : null}
        {item.link ? (
          <Link
            href={item.link.href}
            className="inline-flex min-h-11 items-center gap-1.5 self-start text-[13.5px] font-semibold text-on-insight underline underline-offset-[3px]"
          >
            {item.link.label}
            <ArrowRight aria-hidden className="size-3.5" strokeWidth={1.8} />
          </Link>
        ) : null}
      </div>
      {many ? (
        <div className="mt-auto flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            {items.map((it, i) => {
              const on = i === current;
              return (
                <button
                  key={it.key}
                  type="button"
                  aria-label={on ? `Insight ${i + 1} of ${count}, shown` : `Insight ${i + 1} of ${count}`}
                  aria-current={on ? "true" : undefined}
                  onClick={() => go(i)}
                  className={cx("group flex h-11 cursor-pointer items-center rounded-md transition-[width]", on ? "w-[54px]" : "w-[30px]")}
                >
                  <i
                    aria-hidden
                    className={cx(
                      "block w-full rounded-full forced-colors:bg-[CanvasText]",
                      on ? "h-1.5 bg-on-insight" : "h-1 bg-on-insight/72 group-hover:bg-on-insight",
                    )}
                  />
                </button>
              );
            })}
          </div>
          <span aria-hidden className="text-[13px] font-[650] text-on-insight tabular-nums">
            {current + 1} / {count}
          </span>
        </div>
      ) : null}
    </section>
  );
}
