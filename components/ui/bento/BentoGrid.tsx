import { cx } from "@/lib/ui/cx";

/**
 * The bento layout (elements board E "Gap: 16 px between cards, 1 → 6 → 12 columns"; design-direction §2.2 Layout).
 *
 *   <BentoGrid>
 *     <BentoCell span={{ md: 3, xl: 3 }}>…KPI card…</BentoCell>
 *     <BentoCell span={{ md: 6, xl: 8 }}>…chart card…</BentoCell>
 *     <BentoCell span={{ md: 6, xl: 4 }}>…insight card…</BentoCell>
 *   </BentoGrid>
 *
 * - Columns: 1 below 768 px, 6 from 768 px (`md`), 12 from 1,280 px (`xl`, where the top bar shows every page as a pill).
 *   `span.md` and `span.lg` count in sixths (lg is 1,024 px, still 6 columns), `span.xl` in twelfths. A cell without a span
 *   for a width takes the full row there.
 * - Gap 16 px. Reading and keyboard order is the DOM order at every width (never reorder with CSS).
 * - Every cell is `min-w-0`, so a wide table or chart inside scrolls in its own region instead of stretching the page.
 * - A cell is a column: several cards in one cell stack with the same 16 px gap, and a BentoCard grows to fill the cell, so
 *   cards in one row end at the same height.
 * Span classes are literal maps so Tailwind finds them.
 */
const MD = {
  1: "md:col-span-1",
  2: "md:col-span-2",
  3: "md:col-span-3",
  4: "md:col-span-4",
  5: "md:col-span-5",
  6: "md:col-span-6",
} as const;

const LG = {
  1: "lg:col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-3",
  4: "lg:col-span-4",
  5: "lg:col-span-5",
  6: "lg:col-span-6",
} as const;

const XL = {
  1: "xl:col-span-1",
  2: "xl:col-span-2",
  3: "xl:col-span-3",
  4: "xl:col-span-4",
  5: "xl:col-span-5",
  6: "xl:col-span-6",
  7: "xl:col-span-7",
  8: "xl:col-span-8",
  9: "xl:col-span-9",
  10: "xl:col-span-10",
  11: "xl:col-span-11",
  12: "xl:col-span-12",
} as const;

export interface BentoSpan {
  /** Sixths from 768 px. Default: the full row (6). */
  md?: keyof typeof MD;
  /** Sixths from 1,024 px. Default: the md span. */
  lg?: keyof typeof LG;
  /** Twelfths from 1,280 px. Default: the full row (12). */
  xl?: keyof typeof XL;
}

export function bentoSpanClasses(span: BentoSpan = {}): string {
  return cx(MD[span.md ?? 6], span.lg ? LG[span.lg] : null, XL[span.xl ?? 12]);
}

export function BentoGrid({
  as: Tag = "div",
  className,
  children,
  ...rest
}: { as?: "div" | "section" | "ul" | "ol"; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag className={cx("grid grid-cols-1 items-stretch gap-4 md:grid-cols-6 xl:grid-cols-12", className)} {...rest}>
      {children}
    </Tag>
  );
}

export function BentoCell({
  span,
  as: Tag = "div",
  className,
  children,
  ...rest
}: { span?: BentoSpan; as?: "div" | "li"; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag className={cx("flex min-w-0 flex-col gap-4", bentoSpanClasses(span), className)} {...rest}>
      {children}
    </Tag>
  );
}
