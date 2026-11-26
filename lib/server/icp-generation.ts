/**
 * Automatic ICP from the client's website (CR-003, CR-007). Pure pipeline with injected dependencies, so it runs offline in tests.
 * Order (same rules as research, PRD 7.5): normalize the address -> public-host guard -> robots.txt -> own domain only,
 * at most 8 pages, 1 request per second, basic proxy -> scan for injection -> Claude proposes -> code verifies quotes.
 * CR-007: the user's pasted text and documents are extra untrusted sources (`user:...`); everything from them is labelled From you.
 */
import { AiTaskPending, IcpGenerationError, verifyIcpProposal, type IcpGenerator, type IcpPage } from "@/lib/ai/icp";
import type { BusinessInfo, IcpAnalysis, IcpDraftInput, IcpEvidence, IcpProfile, IcpSection } from "@/lib/contracts";
import { addUserItems, analyze, emptyCriteria, emptyProfile, isComplete, mergeSections, type IcpBody, type UserSectionItems } from "@/lib/domain/icp-analysis";
import { isSameSite, normalizeAndValidateDomain } from "@/lib/research/domain";
import { detectInjection, injectionWarning } from "@/lib/research/injection";
import { createPoliteFetcher } from "@/lib/research/fetch/polite";
import { ResearchFetchError, type PageFetcher } from "@/lib/research/fetch/firecrawl";
import { extractMarkdownLinks } from "@/lib/research/pages";
import { DomainRateLimiter, PageBudget, systemClock, type Clock } from "@/lib/research/rate-limit";
import { fetchRobotsPolicy, type FetchLike } from "@/lib/research/robots";
import { ApiError } from "./errors";
import { NotPublicHostError } from "./net-guard";

export const ICP_MAX_PAGES = 8;

/** Pages that usually say who a company sells to, tried after the real links found on the home page. */
const ICP_BASELINE_PATHS = ["/about", "/about-us", "/services", "/solutions", "/products", "/customers", "/clients", "/case-studies", "/industries"];
const ICP_LINK_KEYWORDS = /(about|service|solution|product|customer|client|case-stud|industr|sector|who-we|work|why)/i;
const SKIP_EXT = /\.(pdf|png|jpe?g|gif|svg|webp|ico|zip|gz|mp[34]|mov|avi|docx?|xlsx?|pptx?|css|js|json|xml|rss|woff2?)$/i;

export interface IcpGenerationDeps {
  /** Plain fetch for robots.txt (our own request, so the public-host guard runs first). */
  fetch: FetchLike;
  /** Page reader (Firecrawl in production, the mock in development and tests). */
  fetchPage: PageFetcher;
  generator: IcpGenerator;
  /** Throws NotPublicHostError for non-public hosts. Skipped for the mock provider. */
  assertPublicHost: (host: string) => Promise<void>;
  clock?: Clock;
  now?: () => Date;
}

/** The development queue accepted the task; the answer comes later (CR-004). Carries what the pipeline already learned. */
export class IcpPendingError extends Error {
  constructor(
    readonly taskId: string,
    readonly domain: string,
    readonly pagesRead: number,
    readonly warnings: string[],
  ) {
    super("Waiting for the AI");
    this.name = "IcpPendingError";
  }
}

/**
 * What the extraction step returns, already verified and narrowed (CR-007 seam with WS-AI: `generateIcpFromPages` returns
 * { criteria (draft shape), profile, evidence }). Until the coordinator joins the WS-AI function, `standInIcpFromPages` below
 * produces this shape from the existing icp-v3 verification; it has no profile sections.
 */
export interface IcpFromPages {
  criteria: IcpDraftInput;
  profile: IcpProfile;
  evidence: IcpEvidence[];
  summary: string;
  injectionSuspected: boolean;
}

/**
 * STAND-IN for the WS-AI function `generateIcpFromPages` (to be replaced by the coordinator when the AI PR lands).
 * Verified-only: the existing verification drops every candidate without a found quote. A site that states no customer industry
 * or country gives an EMPTY DRAFT (CR-007), not an error. Quotes found only in the user's own text (source id `user:...`)
 * are From you, so their evidence is dropped.
 */
export function standInIcpFromPages(raw: unknown, pages: readonly IcpPage[]): IcpFromPages {
  try {
    const v = verifyIcpProposal(raw, pages);
    const evidence = v.evidence.filter((e) => !(e.source_url ?? "").startsWith("user:"));
    return { criteria: v.criteria, profile: emptyProfile(), evidence, summary: v.summary, injectionSuspected: v.injectionSuspected };
  } catch (e) {
    if (e instanceof IcpGenerationError && e.code === "NOT_ENOUGH_INFO") return { criteria: emptyCriteria(), profile: emptyProfile(), evidence: [], summary: "", injectionSuspected: false };
    throw e;
  }
}

export interface IcpGenerationResult extends IcpFromPages {
  /** Empty when no website was read (the ICP comes from the user's own text only). */
  domain: string;
  pagesRead: number;
  warnings: string[];
}

/** The user's pasted text and documents as extra sources (untrusted data, From you). A source with instruction-like text is left out with a warning. */
export function userSourcesFrom(info: BusinessInfo | undefined, warnings: string[]): IcpPage[] {
  if (!info) return [];
  const out: IcpPage[] = [];
  const add = (id: string, text: string | undefined): void => {
    const t = (text ?? "").trim();
    if (!t) return;
    if (detectInjection(t).length > 0) {
      warnings.push("Some of the text you added contained wording that looked like instructions to an AI. That text was ignored.");
      return;
    }
    out.push({ url: id, text: t });
  };
  add("user:pasted", info.pasted_text);
  for (const d of info.documents ?? []) add(`user:doc/${d.name.replace(/[^\w. -]/g, "_").slice(0, 100)}`, d.text);
  return out;
}

/** The finished ICP body, its completeness and its analysis, all computed by code (CR-007). */
export interface AssembledIcp {
  body: IcpBody;
  complete: boolean;
  analysis: IcpAnalysis;
}

/**
 * Joins the fresh extraction (or none), the user's own items and, for a section regenerate, the base version.
 * Regenerate takes ONLY the requested sections from the fresh result; every other section is copied from the base.
 */
export function assembleIcp(i: { fresh: IcpFromPages | null; user: UserSectionItems; base: IcpBody | null; sections: readonly IcpSection[] }): AssembledIcp {
  const freshBody: IcpBody = i.fresh ? { criteria: i.fresh.criteria, profile: i.fresh.profile, evidence: i.fresh.evidence } : { criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] };
  const withUser = addUserItems(freshBody, i.user);
  const body = i.sections.length > 0 ? mergeSections(i.base, withUser, i.sections) : withUser;
  return { body, complete: isComplete(body.criteria), analysis: analyze(body) };
}

export function candidateUrls(domain: string, homeMarkdown: string): string[] {
  const home = `https://${domain}/`;
  const out: string[] = [];
  const seen = new Set<string>([home]);
  const add = (raw: string): void => {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return;
    }
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !isSameSite(u.hostname, domain) || SKIP_EXT.test(u.pathname)) return;
    u.hash = "";
    u.search = "";
    const key = `https://${u.hostname.toLowerCase()}${u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "/"}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(key);
  };
  for (const l of extractMarkdownLinks(homeMarkdown, home)) {
    if (ICP_LINK_KEYWORDS.test(`${l.text} ${new URL(l.url).pathname}`)) add(l.url);
  }
  for (const p of ICP_BASELINE_PATHS) add(`https://${domain}${p}`);
  return out.slice(0, ICP_MAX_PAGES - 1);
}

/** One extraction through the generator (one retry on a bad shape). Throws IcpPendingError when the development queue took the task. */
async function extract(input: { siteDomain: string; pages: IcpPage[]; today: string }, deps: IcpGenerationDeps, domain: string, siteCount: number, warnings: string[]): Promise<IcpFromPages> {
  let verified: IcpFromPages | null = null;
  for (let attempt = 0; attempt < 2 && !verified; attempt++) {
    try {
      verified = standInIcpFromPages(await deps.generator.propose(input), input.pages);
    } catch (e) {
      if (e instanceof AiTaskPending) throw new IcpPendingError(e.taskId, domain, siteCount, warnings);
      if (e instanceof IcpGenerationError && e.code === "SCHEMA_FAILED" && attempt === 0) continue; // one retry
      throw new ApiError("INTERNAL", "The AI service could not build your ICP right now. Please try again.");
    }
  }
  if (!verified) throw new ApiError("INTERNAL", "The AI service could not build your ICP right now. Please try again.");
  if (verified.injectionSuspected) warnings.push("The AI noticed text on your website that looked like instructions to an AI and ignored it.");
  return verified;
}

/**
 * Reads the website (when given) and the user's sources, and returns what could be verified. `websiteInput = null` means there is no
 * website: nothing is fetched, only the user's own pasted text and documents are read (CR-007, AC46).
 */
export async function generateIcpFromWebsite(websiteInput: string | null, deps: IcpGenerationDeps, opts: { userPages?: readonly IcpPage[]; warnings?: string[] } = {}): Promise<IcpGenerationResult> {
  const userPages = opts.userPages ?? [];
  const warnings: string[] = opts.warnings ?? [];
  const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);

  if (websiteInput === null) {
    if (userPages.length === 0) return { criteria: emptyCriteria(), profile: emptyProfile(), evidence: [], summary: "", injectionSuspected: false, domain: "", pagesRead: 0, warnings };
    const verified = await extract({ siteDomain: "(no website)", pages: [...userPages], today }, deps, "", 0, warnings);
    return { ...verified, domain: "", pagesRead: 0, warnings };
  }

  const v = normalizeAndValidateDomain(websiteInput);
  if (!v.ok) throw new ApiError("VALIDATION_FAILED", "Enter your website address, like yourcompany.com.", { website_url: "Enter a website address, like yourcompany.com" });
  const domain = v.domain;
  try {
    await deps.assertPublicHost(domain);
  } catch (e) {
    if (e instanceof NotPublicHostError) throw new ApiError("VALIDATION_FAILED", "That address is not a public website we can read.", { website_url: "Use your public website address" });
    throw e;
  }

  const clock = deps.clock ?? systemClock;
  const robots = await fetchRobotsPolicy(domain, { fetch: deps.fetch });
  if (robots.disallowAll) {
    throw new ApiError("SITE_NOT_READABLE", "Your website's robots.txt does not allow automated reading, so we did not read it. Allow our reader or contact us.");
  }

  const budget = new PageBudget(ICP_MAX_PAGES);
  const polite = createPoliteFetcher({ allowedDomain: domain, robots, limiter: new DomainRateLimiter(clock), budget, fetchPage: deps.fetchPage });
  const pages: IcpPage[] = [];

  const read = async (url: string, isHome: boolean): Promise<string> => {
    try {
      const res = await polite(url);
      const text = res.markdown.trim();
      if (!text) return "";
      if (injectionWarning(url, text)) {
        warnings.push("A page contained text that tried to instruct the AI. That page was ignored.");
        return text; // still used to find links; never sent to the AI
      }
      pages.push({ url, text });
      return text;
    } catch (e) {
      if (e instanceof ResearchFetchError) {
        if (isHome && (e.code === "RESTRICTED" || e.code === "DOMAIN_REDIRECT" || e.code === "ROBOTS_DISALLOWED")) {
          throw new ApiError("SITE_NOT_READABLE", "We could not read your website: it blocks automated readers or redirects elsewhere.");
        }
        if (isHome && e.code === "FETCH_FAILED") throw new ApiError("SITE_NOT_READABLE", "We could not reach your website. Check the address and try again.");
        return ""; // a single failing page is skipped; budget and cancel stop quietly
      }
      throw e;
    }
  };

  const homeText = await read(`https://${domain}/`, true);
  for (const url of candidateUrls(domain, homeText)) await read(url, false);

  if (pages.length === 0) throw new ApiError("SITE_NOT_READABLE", "We could not read any text on your website. Check the address, or try again later.");

  const verified = await extract({ siteDomain: domain, pages: [...pages, ...userPages], today }, deps, domain, pages.length, warnings);
  return { ...verified, domain, pagesRead: pages.length, warnings };
}
