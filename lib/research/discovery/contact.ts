/**
 * Can this company be reached? (CR-009, owner request 2026-12-02.) Pure; no network. Looks only for the ROUTES a company publishes about itself
 * (a contact page link, a company email address, a phone number) and returns their kinds, never the address or number itself, so nothing personal is kept.
 */
export type ContactKind = "contact page" | "email" | "phone";

const CONTACT_PAGE = /\b(contact us|contact sales|get in touch|reach us|talk to (?:us|sales|an expert)|book a (?:demo|call)|request a (?:demo|quote|callback)|write to us|send us a message)\b/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/;

export function detectContact(text: string): ContactKind[] {
  const t = text ?? "";
  const kinds: ContactKind[] = [];
  if (CONTACT_PAGE.test(t)) kinds.push("contact page");
  if (EMAIL.test(t)) kinds.push("email");
  // a phone number needs a "+" or a label nearby so that years, prices and ids are not read as phones
  if (/(?:\+\d[\d\s().-]{7,}\d|\b(?:tel|phone|call us|mobile|whatsapp)\b[^\n]{0,20}\d[\d\s().-]{6,}\d)/i.test(t) && PHONE.test(t)) kinds.push("phone");
  return kinds;
}

/** The text that may be sent to the Laya model: emails and phone numbers are removed, cut to 2,000 characters. Company-level only. */
export function redactForModel(text: string): string {
  return (text ?? "")
    .replace(new RegExp(EMAIL.source, "g"), " ")
    .replace(/\+\d[\d\s().-]{7,}\d/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

/** A model that estimates, from homepage text, the probability (0 to 1) that the company can be reached. null = no estimate (service off, slow or failed). */
export interface ReachabilityEstimator {
  estimate(text: string): Promise<number | null>;
}

/** Cut-off for showing the estimate as matched. Laya ships over-confident (model card), so this is a display threshold only, never a filter. */
export const LAYA_DISPLAY_CUTOFF = 0.5;
