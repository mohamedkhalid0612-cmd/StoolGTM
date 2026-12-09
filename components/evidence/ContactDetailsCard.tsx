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
    <section aria-labelledby="contact-details-heading" className="flex flex-col gap-2.5">
      <h3 id="contact-details-heading" className="m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]">
        From their website
      </h3>
      {rows.length === 0 ? (
        <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">No company contact details from their website yet. They appear after the company is researched, if the site publishes any.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {rows.map((r) => (
            <li key={r.key} className="flex min-w-0 items-start gap-3 rounded-2xl bg-surface-sunken px-3 py-2.5">
              <span aria-hidden className="mt-1 flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-brand">
                <r.icon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="mt-1 text-xs font-semibold text-ink-muted">{r.label}</span>
                {r.href ? (
                  <a href={r.href} {...(r.label === "Contact page" ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="inline-flex min-h-11 items-center text-sm font-medium break-all text-link underline underline-offset-[3px]">
                    {r.value}
                  </a>
                ) : (
                  <b className="flex min-h-11 items-center text-sm font-semibold break-all">{r.value}</b>
                )}
                {r.source ? (
                  <a href={r.source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-[5px] text-[12.5px] text-link underline underline-offset-[3px]">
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
