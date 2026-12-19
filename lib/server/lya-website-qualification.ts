import { type Candidate, type LeadGenContext } from "@/lib/contracts";
import { blockedStatusOf } from "@/lib/domain/run";
import { homepageUrlOf } from "@/lib/research/discovery/run";
import { redactForModel } from "@/lib/research/discovery/contact";
import type { PageReader } from "./discovery-page-reader";
import { scoreShortlist, type LyaWebsiteExcerpt } from "./lya-gtm-client";
import type { Store } from "./store";

const COMMON_WORDS = new Set("about across after also been from have into many more only other over service services than that their them then there these they this those through very what when where which while will with would your company".split(" "));
const words = (text: string): string[] => (text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? [])
  .filter((word) => !COMMON_WORDS.has(word));

function selectExcerpts(text: string, original: string, focus: ReadonlySet<string>): string[] {
  const old = redactForModel(original).toLowerCase();
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((line) => redactForModel(line.replace(/^[#>*\s-]+/, "")))
    .filter((line) => line.length >= 75 && line.length <= 480 && !old.includes(line.slice(0, 75).toLowerCase()))
    .filter((line) => !/cookie consent|privacy policy|all rights reserved|terms of use|skip to content|subscribe to our newsletter/i.test(line))
    .map((line) => ({ line, weight: new Set(words(line).filter((word) => focus.has(word))).size }))
    .sort((a, b) => b.weight - a.weight)
    .map(({ line }) => line.slice(0, 240));
}

async function readEvidence(candidate: Pick<Candidate, "source_url" | "quote">, reader: PageReader, focus: ReadonlySet<string>) {
  const url = homepageUrlOf(candidate.source_url);
  const evidence: LyaWebsiteExcerpt[] = [];
  let pages = 0;
  if (!url) return { pages, evidence };
  const home = await reader.read(url);
  if ("text" in home) {
    pages += 1;
    for (const text of selectExcerpts(home.text, candidate.quote, focus).slice(0, 2)) {
      evidence.push({ text, source: home.via ? "llms" : "homepage" });
    }
  }
  if ("text" in home || home.skipped === "FAILED") {
    const about = await reader.read(new URL("/about", url).href);
    if ("text" in about && (!("text" in home) || home.text !== about.text)) {
      pages += 1;
      for (const text of selectExcerpts(about.text, candidate.quote, focus)) {
        if (!evidence.some((item) => item.text.toLowerCase() === text.toLowerCase())) {
          evidence.push({ text, source: about.via ? "llms" : "about" });
        }
        if (evidence.length === 4) break;
      }
    }
  }
  return { pages, evidence };
}

function websiteQualificationFocus(context: Pick<LeadGenContext, "criteria" | "profile">): ReadonlySet<string> {
  return new Set(words([
    context.criteria.niche ?? "",
    ...context.criteria.industries,
    ...context.profile.pain_points.map(({ text }) => text),
    ...context.profile.offering.map(({ text }) => text),
    ...context.profile.buying_triggers.map(({ text }) => text),
  ].join(" ")));
}

export async function websiteQualificationEvidence(
  context: Pick<LeadGenContext, "criteria" | "profile">,
  candidate: Pick<Candidate, "source_url" | "quote">,
  reader: PageReader,
): Promise<LyaWebsiteExcerpt[]> {
  return (await readEvidence(candidate, reader, websiteQualificationFocus(context))).evidence;
}

/** Store the comparison only. Public excerpts live in memory until the local model has scored them. */
export async function qualifyWithWebsiteEvidence(
  store: Store, orgId: string, runId: string, context: LeadGenContext, candidates: readonly Candidate[], reader: PageReader,
): Promise<void> {
  const gates = await store.loadGateSnapshot(orgId);
  const protectedDomains = new Set([
    ...gates.clients,
    ...gates.suppression.filter((entry) => entry.type === "domain").map((entry) => entry.value),
  ]);
  const focus = websiteQualificationFocus(context);
  const readings = await Promise.all(candidates.map(async (candidate) => {
    const existing = candidate.company_id ? await store.getRunCompany(orgId, candidate.company_id) : null;
    const blocked = protectedDomains.has(candidate.domain) || (existing != null && blockedStatusOf(existing.status) != null);
    return { candidate, blocked, ...(blocked ? { pages: 0, evidence: [] } : await readEvidence(candidate, reader, focus)) };
  }));
  const enriched = readings.filter(({ evidence }) => evidence.length > 0);
  const extra = new Map(enriched.map(({ candidate, evidence }) => [candidate.id, evidence]));
  const scores = enriched.length > 0 ? await scoreShortlist(context, enriched.map(({ candidate }) => candidate), extra) : [];
  const byCandidate = new Map(enriched.map(({ candidate }, index) => [candidate.id, scores[index]]));
  for (const { candidate, blocked, pages, evidence } of readings) {
    const score = byCandidate.get(candidate.id) ?? null;
    if (score == null && evidence.length > 0) continue; // The model failed; retry on a later pass.
    await store.saveLyaEvidenceComparison(orgId, runId, candidate.id, { score, pages, excerpts: evidence.length, blocked });
  }
}
