/**
 * Automatic ICP from the client's website (CR-003). Pure pipeline with injected dependencies, so it runs offline in tests.
 * Order (same rules as research, PRD 7.5): normalize the address -> public-host guard -> robots.txt -> own domain only,
 * at most 8 pages, 1 request per second, basic proxy -> scan for injection -> Claude proposes -> code verifies quotes.
 */
import { AiTaskPending, IcpGenerationError, verifyIcpProposal, type IcpGenerator, type IcpPage, type VerifiedIcp } from "@/lib/ai/icp";
import { isSameSite, normalizeAndValidateDomain } from "@/lib/research/domain";
import { injectionWarning } from "@/lib/research/injection";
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

export interface IcpGenerationResult extends VerifiedIcp {
  domain: string;
  pagesRead: number;
  warnings: string[];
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

export async function generateIcpFromWebsite(websiteInput: string, deps: IcpGenerationDeps): Promise<IcpGenerationResult> {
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
  const warnings: string[] = [];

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

  const input = { siteDomain: domain, pages, today: (deps.now?.() ?? new Date()).toISOString().slice(0, 10) };
  let verified: VerifiedIcp | null = null;
  for (let attempt = 0; attempt < 2 && !verified; attempt++) {
    try {
      verified = verifyIcpProposal(await deps.generator.propose(input), pages);
    } catch (e) {
      if (e instanceof AiTaskPending) throw new IcpPendingError(e.taskId, domain, pages.length, warnings);
      if (e instanceof IcpGenerationError && e.code === "NOT_ENOUGH_INFO") {
        throw new ApiError("ICP_NOT_ENOUGH_INFO", "Your website does not say enough about who your customers are. Add a short note about your customers to the site, or adjust the ICP by hand.");
      }
      if (e instanceof IcpGenerationError && e.code === "SCHEMA_FAILED" && attempt === 0) continue; // one retry
      throw new ApiError("INTERNAL", "The AI service could not build your ICP right now. Please try again.");
    }
  }
  if (!verified) throw new ApiError("INTERNAL", "The AI service could not build your ICP right now. Please try again.");
  if (verified.injectionSuspected) warnings.push("The AI noticed text on your website that looked like instructions to an AI and ignored it.");
  return { ...verified, domain, pagesRead: pages.length, warnings };
}
