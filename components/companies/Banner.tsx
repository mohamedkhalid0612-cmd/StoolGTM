import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * The message strip of the Companies, Company and Holds boards (".banner info / ok / warn / danger"): a 16 px-radius soft
 * panel with an icon, an optional bold title and the words. Errors use `role="alert"`, everything else `role="status"`.
 * Colour never carries the meaning alone: every tone has its own icon and the words say what happened.
 *
 *   <Banner tone="danger">Type part of a company name or domain to search.</Banner>
 *   <Banner tone="warn" title="Needs a person">Something does not add up…</Banner>
 *   <Banner tone="info" action={<Btn size="sm">Try again</Btn>}>…</Banner>
 *
 * `icon` replaces the tone icon (the "reading the website" state shows a spinner). The words sit in a div, so a banner may hold
 * several paragraphs.
 */
type Tone = "info" | "ok" | "warn" | "danger";

const TONES: Record<Tone, { box: string; icon: LucideIcon }> = {
  info: { box: "bg-info-soft text-info", icon: Info },
  ok: { box: "bg-success-soft text-success", icon: CircleCheck },
  warn: { box: "bg-warning-soft text-warning", icon: TriangleAlert },
  danger: { box: "bg-danger-soft text-danger", icon: CircleAlert },
};

export function Banner({
  tone,
  title,
  action,
  icon,
  className,
  children,
  ...rest
}: { tone: Tone; title?: string; action?: React.ReactNode; icon?: React.ReactNode; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children" | "title">) {
  const { box, icon: Icon } = TONES[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm leading-normal", action ? "items-center" : null, box, className)} {...rest}>
      {icon ?? <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0" strokeWidth={1.9} />}
      <div className="min-w-0 flex-1">
        {title ? <b className="block font-[650]">{title}</b> : null}
        {children}
      </div>
      {action ? <span className="shrink-0">{action}</span> : null}
    </div>
  );
}
