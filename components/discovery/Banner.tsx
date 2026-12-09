import { CircleAlert, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * A message above the cards, as the Find companies board draws it (`.banner`): a soft tint, an icon and a bold title, then the words.
 * Colour is never the only signal: every tone has its own icon and the title says what it is.
 *
 *   <Banner tone="info" title="View only">Only an admin can find companies, change the shortlist or confirm it.</Banner>
 *   <Banner tone="danger" title="That did not work">{message}</Banner>      read out at once (role="alert")
 *   <Banner tone="warning" title="This is taking longer than usual">…</Banner>   read out politely (role="status")
 */
const TONES: Record<"info" | "warning" | "danger", { box: string; icon: LucideIcon }> = {
  info: { box: "bg-info-soft text-info", icon: Info },
  warning: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
  danger: { box: "bg-danger-soft text-danger", icon: CircleAlert },
};

export function Banner({ tone, title, children, className }: { tone: keyof typeof TONES; title: string; children?: React.ReactNode; className?: string }) {
  const { box, icon: Icon } = TONES[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm leading-normal", box, className)}>
      <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0" strokeWidth={1.8} />
      <p className="m-0 min-w-0 flex-1">
        <b className="block font-semibold">{title}</b>
        {children}
      </p>
    </div>
  );
}
