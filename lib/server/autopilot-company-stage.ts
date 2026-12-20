import type { StageEvidence } from "@/lib/research/company-stage";
import { extractStageEvidence, stageQuery } from "@/lib/research/company-stage";
import { createFirecrawlSearch } from "@/lib/research/discovery/firecrawl-search";

const DAY = 86_400_000;
const cache = new Map<string, { expires: number; value: Promise<StageEvidence | null> }>();
type Company = { id: string; name: string; domain: string; country: string | null };

/**
 * One public search per company (snippets only, nothing fetched) for proof of an early funding round or a recent founding year. Cached for a
 * day (10 minutes after a failure) so a tick that looks at the same company many times costs one search. Off, like every real lookup, unless
 * the real discovery provider and a key are set; then it answers null and the stage simply stays unknown.
 */
export async function loadCompanyStageEvidence(company: Company, at: Date, env = process.env): Promise<StageEvidence | null> {
  const apiKey = env.FIRECRAWL_API_KEY?.trim();
  if (env.DISCOVERY_PROVIDER?.trim().toLowerCase() === "mock" || env.DISCOVERY_ALLOW_REAL === "0" || !apiKey) return null;
  const hit = cache.get(company.id);
  if (hit && hit.expires > at.getTime()) return hit.value;
  const query = stageQuery(company);
  if (!query) return null;
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  const search = createFirecrawlSearch({ apiKey, fetch: (input, init) => fetch(input, init as RequestInit), timeoutMs: 8_000 });
  let ttl = DAY;
  const value = search.search(query, { limit: 8 })
    .then((hits) => extractStageEvidence(hits, company, at))
    .catch(() => { ttl = 10 * 60_000; return null; });
  const entry = { expires: at.getTime() + DAY, value };
  cache.set(company.id, entry);
  void value.then(() => { entry.expires = at.getTime() + ttl; });
  return value;
}

export function resetCompanyStageCache() {
  cache.clear();
}
