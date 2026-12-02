/**
 * Small, reviewed synonym lists for the words of a niche or industry, used ONLY on a company's own homepage (a homepage says "SaaS platform for
 * enterprise teams", not "B2B software companies"). A niche or industry word counts as present when the page has the word itself or one of its
 * synonyms; the matching is the same stemmed whole-word matching as everywhere else. A synonym is a word or phrase that honestly means the same
 * kind of company, never a loose association. Keys are written in plain form and stemmed when the table is built.
 */
import { hasPhrase, stem, normalizeText } from "./text";

export const NICHE_SYNONYMS: Record<string, string[]> = {
  software: ["saas", "platform", "app", "application", "cloud", "api", "sdk", "web app", "mobile app"],
  saas: ["software as a service", "cloud software", "subscription software", "platform"],
  b2b: ["business to business", "enterprise", "enterprises", "business customers", "for businesses", "for business", "sme", "smes"],
  b2c: ["consumers", "business to consumer", "shoppers", "customers like you"],
  startup: ["start up", "scale up", "scaleup", "venture backed", "seed round", "series a", "series b", "early stage", "founded in"],
  fintech: ["payments", "lending", "neobank", "digital banking", "financial technology", "wallet", "insurtech"],
  ecommerce: ["online store", "online shop", "webshop", "marketplace", "checkout"],
  retail: ["shop", "store", "stores", "boutique", "shoppers"],
  agency: ["studio", "consultancy", "creative team", "marketing partner"],
  marketing: ["advertising", "branding", "seo", "social media", "campaigns", "digital marketing"],
  consulting: ["consultancy", "advisory", "advisors", "advisers"],
  logistics: ["freight", "shipping", "supply chain", "delivery", "warehousing", "courier"],
  manufacturing: ["factory", "production", "manufacturer", "manufacturers", "fabrication"],
  healthcare: ["clinic", "clinics", "hospital", "patients", "medical", "health care"],
  dental: ["dentist", "dentists", "dentistry", "orthodontic", "orthodontics"],
  education: ["school", "schools", "learning", "courses", "training", "edtech", "students"],
  construction: ["builders", "building contractor", "contractors", "civil engineering"],
  restaurant: ["dining", "cafe", "eatery", "bistro"],
  hotel: ["resort", "accommodation", "hospitality", "guest house"],
  energy: ["solar", "renewable", "utilities", "electricity"],
  ai: ["artificial intelligence", "machine learning", "ml", "generative", "llm"],
  analytics: ["data platform", "business intelligence", "dashboards", "insights", "reporting"],
  cybersecurity: ["security", "infosec", "threat detection"],
  automation: ["workflow", "rpa", "robotic process", "no code"],
  property: ["real estate", "realty", "estate agent", "lettings"],
  insurance: ["insurer", "underwriting", "insurtech"],
  recruitment: ["staffing", "hiring platform", "talent acquisition", "headhunting"],
  design: ["designers", "creative studio", "branding"],
  travel: ["tours", "holidays", "bookings", "tour operator"],
  fitness: ["gym", "gyms", "personal training", "wellness"],
};

/** The table with its keys stemmed, so lookups use the same word forms as the matcher. */
const BY_STEM: Map<string, string[]> = new Map(Object.entries(NICHE_SYNONYMS).map(([k, v]) => [stem(normalizeText(k)), v]));

/** The synonyms of a word (already stemmed, as industryWords returns it); an empty list for a word nobody listed. */
export function synonymsOf(stemmedWord: string): readonly string[] {
  return BY_STEM.get(stemmedWord) ?? [];
}

/** True when the text carries one of the word's synonyms as whole words. */
export function textHasSynonymOf(text: string, stemmedWord: string): boolean {
  return synonymsOf(stemmedWord).some((s) => hasPhrase(text, s));
}
