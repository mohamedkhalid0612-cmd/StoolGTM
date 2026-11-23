import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { Button } from "./Button";

type AlertTone = "info" | "success" | "warning" | "danger";

const ALERT_TONES: Record<AlertTone, { box: string; icon: LucideIcon }> = {
  info: { box: "border-secondary/30 bg-secondary/5 text-ink", icon: Info },
  success: { box: "border-primary/30 bg-primary/5 text-ink", icon: CircleCheck },
  warning: { box: "border-warning/40 bg-warning-soft text-ink", icon: TriangleAlert },
  danger: { box: "border-danger/40 bg-danger-soft text-ink", icon: CircleAlert },
};

/** Inline message. Errors use role="alert" (announced at once); others use role="status" (announced politely). */
export function Alert({ tone = "info", title, children, className }: { tone?: AlertTone; title?: string; children?: React.ReactNode; className?: string }) {
  const { box, icon: Icon } = ALERT_TONES[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex gap-3 rounded-control border p-4 text-sm", box, className)}>
      <Icon aria-hidden className={cx("mt-0.5 size-5 shrink-0", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-primary")} />
      <div className="space-y-1">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className="text-muted-aa">{children}</div> : null}
      </div>
    </div>
  );
}

export function LoadingState({ label = "Loading…", className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cx("flex items-center gap-3 p-6 text-sm text-muted-aa", className)}>
      <LoaderCircle aria-hidden className="size-5 animate-spin text-secondary" />
      {label}
    </div>
  );
}

/** Placeholder block while content loads. Decorative: the surrounding region announces the loading state. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-control bg-line", className)} />;
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-muted bg-card p-8 text-center">
      <Icon aria-hidden className="mx-auto size-8 text-secondary" />
      <h2 className="mt-3 text-lg">{title}</h2>
      {children ? <p className="mx-auto mt-1 max-w-md text-sm text-muted-aa">{children}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-card border border-danger/40 bg-danger-soft p-6">
      <div className="flex gap-3">
        <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
        <div className="space-y-2">
          <h2 className="text-base font-medium text-danger">{title}</h2>
          <p className="text-sm text-ink">{message}</p>
          {onRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
