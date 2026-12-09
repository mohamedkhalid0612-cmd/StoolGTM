import { cx } from "@/lib/ui/cx";

/**
 * A bento card for the Find companies page whose first line is not the plain "title on the left" of the library's BentoCard (a dark pill above the
 * title, a centred message, no card at all on phones for the shortlist). It has the same look: 24 px corners, white, a 1 px light top edge and a soft
 * wide shadow, 20 px padding (24 px from 640 px). Named by `labelledBy`, the id of its heading.
 *
 *   <DCard labelledBy="check-h"> <h2 id="check-h" className="text-card-title">…</h2> … </DCard>
 *
 * It grows to the height of its bento cell (cards in one row end together). Pass `as="aside"` for the contact panel.
 */
export function DCard({
  as: Tag = "section",
  labelledBy,
  className,
  children,
  ...rest
}: { as?: "section" | "aside" | "div"; labelledBy?: string; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag aria-labelledby={labelledBy} className={cx("relative flex min-w-0 flex-1 flex-col gap-3.5 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6", className)} {...rest}>
      {children}
    </Tag>
  );
}

/** The card heading: 20 px, weight 500 (the board's `.ct2`). */
export function CardTitle({ id, className, children, ...rest }: { id?: string; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLHeadingElement>, "className" | "children">) {
  return (
    <h2 id={id} className={cx("m-0 text-card-title font-medium text-ink", className)} {...rest}>
      {children}
    </h2>
  );
}

/** The 15 px bold line that starts a block inside a card ("Check who can be reached", "Not happy with this list?"). */
export function BlockTitle({ as: Tag = "p", className, children }: { as?: "p" | "h3"; className?: string; children: React.ReactNode }) {
  return <Tag className={cx("m-0 text-[15px] font-semibold text-ink", className)}>{children}</Tag>;
}
