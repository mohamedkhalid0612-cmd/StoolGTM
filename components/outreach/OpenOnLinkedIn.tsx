import { ExternalLink } from "lucide-react";
import { linkedinCompanySearchUrl } from "@/lib/contracts/outreach";

/**
 * "Open on LinkedIn" (CR-015 decision 6): a plain link that opens a LinkedIn company search for the company name, in the person's own browser and a new tab.
 * It is a bare `<a>`: no request to our server, no click handler, no tracking, and nothing stored about the click. Our server never talks to LinkedIn.
 * Only the company name goes into the address, built here from `linkedinCompanySearchUrl` (the contract's one rule for it).
 * The button look is the grey secondary button of the Companies boards.
 */
export function OpenOnLinkedIn({ companyName }: { companyName: string }) {
  return (
    <a
      href={linkedinCompanySearchUrl(companyName)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-[7px] rounded-[14px] bg-surface-sunken px-[18px] text-sm font-semibold whitespace-nowrap text-ink no-underline transition-colors hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
    >
      <ExternalLink aria-hidden className="size-4" />
      Open on LinkedIn
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
