import { Mail, Phone, Globe, CircleCheck } from "lucide-react";
import type { ContactSummary } from "@/lib/ui/discovery";

const ICON: Record<string, typeof Mail> = { email: Mail, phone: Phone, "contact page": Globe };

/**
 * The companies that can be contacted, in their own panel, with how many there are. The routes are kinds only ("email", "phone", "contact page"):
 * the server never stores the address or number itself. A Laya number, when present, is a model estimate shown for information.
 */
export function ContactPanel({ summary, total }: { summary: ContactSummary; total: number }) {
  const n = summary.reachable.length;
  return (
    <section aria-labelledby="contact-h" className="overflow-hidden rounded-card border border-line bg-card">
      <div className="flex flex-wrap items-center gap-3.5 bg-tint px-5 py-4">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-accent">
          <CircleCheck aria-hidden className="size-3.5" />
          {n} of {total} can be contacted
        </span>
        <h2 id="contact-h" className="min-w-60 flex-1 text-base font-semibold">
          Companies that can be contacted
        </h2>
      </div>
      <p className="px-5 pt-3 text-sm text-muted-aa">
        Each one shows a contact page, a company email or a phone number on its own site{summary.removed > 0 ? `. ${summary.removed} without a confirmed route ${summary.removed === 1 ? "was" : "were"} removed (you can bring them back below)` : ""}
        {summary.unconfirmed > 0 ? `. ${summary.unconfirmed} still on the list had no route confirmed` : ""}.
      </p>
      {n === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-aa">No company on the list has a confirmed contact route yet.</p>
      ) : (
        <ul aria-label="Companies that can be contacted" className="grid gap-2.5 p-5 sm:grid-cols-2">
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
    </section>
  );
}
