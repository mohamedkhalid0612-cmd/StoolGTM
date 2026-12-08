import { Mail, Phone, Globe, CircleCheck } from "lucide-react";
import type { ContactSummary } from "@/lib/ui/discovery";

const ICON: Record<string, typeof Mail> = { email: Mail, phone: Phone, "contact page": Globe };

/**
 * The companies that can be contacted, in their own panel, with how many there are. The routes are kinds only ("email", "phone", "contact page"):
 * the server never stores the address or number itself. A Laya number, when present, is a model estimate shown for information.
 * From 1,280 px the panel stays in view while the shortlist scrolls, just below the sticky top bar (4.25 rem bar + 1 rem gap).
 */
export function ContactPanel({ summary, total }: { summary: ContactSummary; total: number }) {
  const n = summary.reachable.length;
  return (
    <aside aria-labelledby="contact-h" className="flex max-h-[70vh] flex-col overflow-hidden rounded-card border border-line bg-card xl:sticky xl:top-[5.25rem] xl:max-h-[calc(100vh-6.25rem)]">
      <div className="flex shrink-0 flex-wrap items-center gap-3 bg-tint px-4 py-3.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-accent">
          <CircleCheck aria-hidden className="size-3.5" />
          {n} of {total} can be contacted
        </span>
        <h2 id="contact-h" className="min-w-0 flex-1 basis-40 text-base font-semibold">
          Companies that can be contacted
        </h2>
      </div>
      <p className="shrink-0 border-b border-line px-4 py-3 text-xs text-muted-aa">
        Each one shows a contact page, a company email or a phone number on its own site{summary.removed > 0 ? `. ${summary.removed} without a confirmed route ${summary.removed === 1 ? "was" : "were"} removed (you can bring them back below)` : ""}
        {summary.unconfirmed > 0 ? `. ${summary.unconfirmed} still on the list had no route confirmed` : ""}.
      </p>
      {n === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-aa">No company on the list has a confirmed contact route yet.</p>
      ) : (
        <ul aria-label="Companies that can be contacted" tabIndex={0} className="grid min-h-0 flex-1 grid-cols-1 content-start gap-2.5 overflow-y-auto overscroll-contain p-4 focus-visible:outline-2 focus-visible:outline-secondary">
          {summary.reachable.map((c) => (
            <li key={c.id} className="flex min-w-0 flex-col gap-1.5 rounded-2xl bg-background px-4 py-3">
              <b className="truncate text-sm font-semibold">{c.name}</b>
              <span className="truncate text-xs text-muted-aa">{c.domain}</span>
              <span className="flex flex-wrap gap-1.5">
                {c.routes.split(", ").map((r) => {
                  const Icon = ICON[r] ?? Globe;
                  return (
                    <span key={r} className="inline-flex items-center gap-1 rounded-full bg-lime-soft px-2.5 py-0.5 text-xs font-semibold text-primary">
                      <Icon aria-hidden className="size-3" />
                      {r}
                    </span>
                  );
                })}
                {c.viaLlms ? <span className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted-aa">from their llms.txt</span> : null}
              </span>
              {c.laya ? <span className="text-xs text-muted-aa">{c.laya.charAt(0).toUpperCase() + c.laya.slice(1)}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
