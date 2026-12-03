/**
 * Company contact details found on a page, by CODE (owner request 2026-12-03: show how to contact a researched company on the research page).
 * Pure; no network. Finds only what a company publishes about itself: a contact page link, a role-based company email address (info@, sales@,
 * hello@ ...) and a main phone number. An email that looks like a person (john.smith@) is never kept: no personal data is stored (PRD data rules).
 * Every value comes with the page line it was found on, so it is shown as a sourced fact, never as a guess.
 */
import { getRegistrableDomain, isSameSite } from "./domain";

export type ContactField = "contact_email" | "contact_phone" | "contact_page";

export interface ContactDetail {
  field: ContactField;
  /** The address, number or page URL as it should be shown. */
  value: string;
  /** One short sentence, e.g. "Company email: info@acme.example". */
  claim: string;
  /** The page line the value was found on (at most 300 characters). */
  snippet: string;
}

/** Fields written by this module. They are shown on the research page but never score a company or count as a fact for the score. */
export const isContactField = (field: string | undefined): boolean => !!field && field.startsWith("contact_");

/** Local parts of addresses a company publishes for the public. Anything else may be a person and is not kept. */
const ROLE_LOCAL = new Set([
  "info", "contact", "contacts", "hello", "hi", "hey", "sales", "support", "help", "enquiries", "enquiry", "inquiries", "inquiry", "office", "admin",
  "team", "service", "services", "customercare", "customer", "care", "mail", "marketing", "business", "partnerships", "partners", "press", "media",
  "careers", "jobs", "hr", "accounts", "billing", "general", "reception", "connect", "bd", "pci", "demo", "reachus", "talk", "welcome", "enquire",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const MAILTO_RE = /mailto:([^)\s>"'\]]+)/gi;
const TEL_RE = /tel:(\+?[\d\-\s().%]{7,22})/gi;
const PLUS_PHONE_RE = /\+\d[\d\s().-]{7,}\d/g;
const LINK_RE = /\[([^\]]{0,120})\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const CONTACT_TEXT = /\b(contact(?: us| sales| page)?|get in touch|reach us|talk to (?:us|sales)|enquir(?:y|ies)|book a (?:call|demo))\b/i;

const IMG_RE = /!\[[^\]]*\]\([^)]*\)/g;

const MAX_PER_KIND = 3;

const cut = (line: string, value: string): string => {
  const t = line.replace(/\s+/g, " ").trim();
  if (t.length <= 300) return t;
  const at = Math.max(0, t.indexOf(value));
  const start = Math.max(0, Math.min(at - 120, t.length - 300));
  return t.slice(start, start + 300).trim();
};

function cleanEmail(raw: string): string | null {
  const e = raw.split("?")[0]!.replace(/[.,;:)\]>]+$/, "").toLowerCase();
  const m = /^([a-z0-9._%+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(e);
  if (!m) return null;
  if (/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(e)) return null; // an image name such as logo@2x.png
  return e;
}

/** Role-based = the part before "@" is a known public mailbox, optionally with a separator or digits (info-uae, sales2). */
export function isRoleEmail(email: string): boolean {
  const local = email.split("@")[0]!.toLowerCase();
  if (ROLE_LOCAL.has(local)) return true;
  const first = local.split(/[._+-]/)[0]!.replace(/\d+$/, "");
  return ROLE_LOCAL.has(first) && local.split(/[._+-]/).length <= 2 && first.length >= 2;
}

function phoneDigits(s: string): string {
  return s.replace(/[^\d]/g, "");
}

/**
 * `domain` is the company's host; `pageUrl` the page the text came from (relative links are resolved against it).
 * Returns at most 3 emails, 3 phones and 1 contact page, in the order they appear.
 */
export function extractContactDetails(markdown: string, domain: string, pageUrl: string): ContactDetail[] {
  const out: ContactDetail[] = [];
  const seen = new Set<string>();
  const counts: Record<ContactField, number> = { contact_email: 0, contact_phone: 0, contact_page: 0 };
  const add = (d: ContactDetail): void => {
    const key = `${d.field}|${d.field === "contact_phone" ? phoneDigits(d.value) : d.value.toLowerCase()}`;
    if (seen.has(key)) return;
    const max = d.field === "contact_page" ? 1 : MAX_PER_KIND;
    if (counts[d.field] >= max) return;
    seen.add(key);
    counts[d.field]++;
    out.push(d);
  };

  const company = getRegistrableDomain(domain);
  const pages: Array<{ url: string; strong: boolean; line: string; link: string }> = [];
  for (const line of (markdown ?? "").split(/\r?\n/)) {
    if (!line.trim() || line.length > 6000) continue;

    // emails: a mailto link, or a plain address on the company's own domain; role-based only
    const mailto = new Set<string>();
    for (const m of line.matchAll(MAILTO_RE)) {
      const e = cleanEmail(decodeURIComponent(m[1]!));
      if (e) mailto.add(e);
    }
    const plain = new Set<string>();
    for (const m of line.matchAll(EMAIL_RE)) {
      const e = cleanEmail(m[0]);
      if (e) plain.add(e);
    }
    for (const e of new Set([...mailto, ...plain])) {
      if (!isRoleEmail(e)) continue;
      const host = e.split("@")[1]!;
      const ownDomain = !!company && getRegistrableDomain(host) === company;
      if (!ownDomain && !mailto.has(e)) continue; // an address of another company in running text is not this company's
      add({ field: "contact_email", value: e, claim: `Company email: ${e}`, snippet: cut(line, e) });
    }

    // phones: a tel: link (the visible number on the same line is shown when there is one), or a number with a country prefix
    const visible = [...line.matchAll(PLUS_PHONE_RE)].map((m) => m[0].trim().replace(/[\s.-]+$/, ""));
    for (const m of line.matchAll(TEL_RE)) {
      const digits = phoneDigits(m[1]!);
      if (digits.length < 8 || digits.length > 15) continue;
      const display = visible.find((v) => phoneDigits(v) === digits) ?? m[1]!.trim();
      add({ field: "contact_phone", value: display, claim: `Company phone: ${display}`, snippet: cut(line, display) });
    }
    for (const v of visible) {
      const digits = phoneDigits(v);
      if (digits.length < 8 || digits.length > 15) continue;
      add({ field: "contact_phone", value: v, claim: `Company phone: ${v}`, snippet: cut(line, v) });
    }

    // the contact page: a link on this site whose text says contact; /contact paths first (images inside a link are dropped first: [![](logo.png)Contact us](/contact-us))
    for (const m of line.replace(IMG_RE, "").matchAll(LINK_RE)) {
      const text = m[1] ?? "";
      if (!CONTACT_TEXT.test(text) && !/\/contact/i.test(m[2] ?? "")) continue;
      let u: URL;
      try {
        u = new URL(m[2]!, pageUrl);
      } catch {
        continue;
      }
      if ((u.protocol !== "https:" && u.protocol !== "http:") || !isSameSite(u.hostname, domain)) continue;
      u.hash = "";
      u.search = "";
      const url = u.toString();
      if (/\.(pdf|png|jpe?g|gif|svg|webp)$/i.test(u.pathname)) continue;
      const strong = /contact/i.test(u.pathname);
      // A link that only SAYS contact must be a short link text ("Contact us") to another page. Long page titles such as "Best Data Solutions | Contact Us Today"
      // (llms.txt and SEO titles) point to ordinary pages, and the home page is never a contact page.
      if (!strong && (text.trim().length > 40 || u.pathname === "/")) continue;
      pages.push({ url, strong, line, link: m[0] });
    }
  }
  // one contact page: a /contact-looking path first, else the first link whose text says contact
  const best = pages.find((p) => p.strong) ?? pages[0];
  if (best) add({ field: "contact_page", value: best.url, claim: `Contact page: ${best.url}`, snippet: cut(best.line, best.link) });
  return out;
}
