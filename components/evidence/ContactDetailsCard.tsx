import { ExternalLink, Globe, Mail, Phone } from "lucide-react";
import type { FindingView } from "@/lib/contracts/evidence";
import { contactDetails, contactValue } from "@/lib/ui/evidence";
import { safeHttpUrl } from "@/lib/ui/discovery";

/**
 * How to contact the researched company, found by code on its own website (a public contact page, role-based company emails such as info@, a main
 * phone number). Each value has its source page. Personal addresses are never stored. Shown only when something was found.
 */
export function ContactDetailsCard({ findings }: { findings: readonly FindingView[] }) {
  const d = contactDetails(findings);
  const rows: Array<{ key: string; icon: typeof Mail; label: string; value: string; href: string | null; source: string | null }> = [
    ...d.emails.map((f) => ({ key: f.id, icon: Mail, label: "Email", value: contactValue(f), href: `mailto:${contactValue(f)}`, source: safeHttpUrl(f.source_url ?? "") })),
    ...d.phones.map((f) => ({ key: f.id, icon: Phone, label: "Phone", value: contactValue(f), href: null, source: safeHttpUrl(f.source_url ?? "") })),
    ...(d.page ? [{ key: d.page.id, icon: Globe, label: "Contact page", value: contactValue(d.page), href: safeHttpUrl(contactValue(d.page)), source: safeHttpUrl(d.page.source_url ?? "") }] : []),
  ];
  return (
    <section aria-labelledby="contact-details-heading" className="space-y-3">
      <h3 id="contact-details-heading" className="text-base font-medium text-ink">
        From their website
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-aa">No company contact details from their website yet. They appear after the company is researched, if the site publishes any.</p>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {rows.map((r) => (
            <li key={r.key} className="flex min-w-0 items-start gap-3 rounded-2xl bg-background px-4 py-3">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-lime-soft text-primary">
                <r.icon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs font-semibold text-muted-aa">{r.label}</span>
                {r.href ? (
                  <a href={r.href} {...(r.label === "Contact page" ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="text-sm font-semibold break-all">
                    {r.value}
                  </a>
                ) : (
                  <span className="text-sm font-semibold break-all">{r.value}</span>
                )}
                {r.source ? (
                  <a href={r.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-aa">
                    Seen on their website
                    <ExternalLink aria-hidden className="size-3" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
