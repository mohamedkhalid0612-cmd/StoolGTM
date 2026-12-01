/**
 * "Is this a company website?" rules added after the first real search (owner request): job boards and applicant systems, startup databases,
 * accelerators, funds, ecosystem and government bodies, news and magazines, podcasts and forums, plus title and snippet cues of an article or a list.
 * Pure. Every list entry and every rule has a test (sites.test.ts), including honest company pages that must pass.
 */
import { parse } from "tldts";

/** Job boards and applicant tracking systems (registrable domain, any host under it). */
export const JOB_BOARD_DOMAINS = [
  "ashbyhq.com", "smartrecruiters.com", "bamboohr.com", "workday.com", "myworkdayjobs.com", "icims.com", "jobvite.com", "teamtailor.com", "personio.de",
  "himalayas.app", "meetfrank.com", "dice.com", "jooble.org", "adzuna.com", "careerjet.com", "talent.com", "seek.com.au", "jobserve.com", "wuzzuf.net",
  "shine.com", "foundit.in", "timesjobs.com", "apna.co", "hirist.com", "instahyre.com", "cutshort.io", "weworkremotely.com", "remoteok.com", "remote.co",
  "otta.com", "arc.dev", "turing.com", "toptal.com", "upwork.com", "fiverr.com", "freelancer.com", "naukrigulf.com", "bayt.com", "jobstreet.com",
  "hiredly.com", "internshala.com", "ambitionbox.com", "wellfound.com", "angel.co", "landed.jobs", "builtin.com",
];

/** Startup databases, directories, ecosystem platforms, accelerators, funds, associations (registrable domain). */
export const ECOSYSTEM_DOMAINS = [
  // company lists, "top companies" databases, agency rankings and contact databases
  "growthlist.co", "goodfirms.co", "designrush.com", "sortlist.com", "themanifest.com", "topdevelopers.co", "upcity.com", "expertise.com", "trustradius.com", "softwaresuggest.com", "softwareworld.co", "sourceforge.net", "alternativeto.net", "getlatka.com", "leadiq.com", "signalhire.com", "contactout.com", "clearbit.com", "thomasnet.com", "globalspec.com", "companiesmarketcap.com", "ensun.io", "craft.co", "comparably.com", "topyaps.com", "techbehemoths.com", "itfirms.co", "appfutura.com", "bestcompanies.com", "clutch.co",

  "topstartups.io", "ycombinator.com", "tracxn.com", "dealroom.co", "f6s.com", "startupblink.com", "startupstash.com", "angellistindia.com",
  "foundersbase.com", "ventureintelligence.com", "500.co", "1337.ventures", "hub71.com", "t-hub.co", "mymagic.my", "nasscom.in", "abudhabistartup.com",
  "startupfox.in", "producthunt.com", "betalist.com", "yourstory.com", "inc42.com", "entrepreneur.com", "vccircle.com", "sifted.eu", "eu-startups.com",
  "wamda.com", "magnitt.com", "techinasia.com", "e27.co", "startupindia.gov.in", "techstars.com", "seedcamp.com", "plugandplaytechcenter.com", "antler.co",
  "sequoiacap.com", "a16z.com", "accel.com", "500global.com", "crunchbase.com", "pitchbook.com", "cbinsights.com", "startupranking.com", "growjo.com",
  "angellist.com", "indiehackers.com", "gust.com", "seedtable.com", "startupgenome.com", "startupnation.com", "dubaifuture.ae", "difc.ae", "adgm.com",
  "in5.ae", "flat6labs.com", "mdec.my", "cyberjaya.com", "startupmalaysia.org", "mavcap.com", "khazanah.com.my",
];

/** News, magazines, wires (registrable domain). More are caught by the "news" label rule. */
export const MORE_NEWS_DOMAINS = [
  "gulfnews.com", "techround.co.uk", "khaleejtimes.com", "thenationalnews.com", "arabnews.com", "timesofindia.com", "indiatimes.com", "hindustantimes.com",
  "livemint.com", "economictimes.com", "moneycontrol.com", "thehindu.com", "ndtv.com", "thestar.com.my", "straitstimes.com", "scmp.com", "zawya.com",
  "wired.com", "theverge.com", "mashable.com", "venturebeat.com", "fastcompany.com", "inc.com", "hbr.org", "wsj.com", "bbc.co.uk", "cnbc.com",
  "tech.eu", "thenextweb.com", "engadget.com", "zdnet.com", "gizmodo.com", "vice.com", "huffpost.com", "buzzfeed.com", "msn.com", "ndtv.com",
];

/** Podcasts, video, Q&A and forums. */
export const MEDIA_AND_FORUM_DOMAINS = [
  "spotify.com", "soundcloud.com", "vimeo.com", "twitch.tv", "dailymotion.com", "stackexchange.com", "stackoverflow.com", "superuser.com", "serverfault.com",
  "podbean.com", "buzzsprout.com", "anchor.fm", "castbox.fm", "stitcher.com", "iheart.com", "podcasts.google.com", "goodreads.com", "slideshare.net",
];

/** Hosts (any subdomain match on a label boundary) that are not companies although their registrable domain is: apple podcasts, google news. */
export const BLOCKED_HOSTS = ["podcasts.apple.com", "music.apple.com", "itunes.apple.com", "news.google.com", "play.google.com", "chrome.google.com", "news.ycombinator.com"];

/** Brand labels (before the public suffix, any country) added for the sites above. Distinctive names only. */
export const SITE_BRAND_LABELS = [
  "growthlist", "goodfirms", "designrush", "sortlist", "themanifest", "topdevelopers", "upcity", "trustradius", "softwaresuggest", "softwareworld", "sourceforge", "getlatka", "leadiq", "signalhire", "contactout", "thomasnet", "globalspec", "companiesmarketcap", "ensun", "comparably", "topyaps", "techbehemoths", "itfirms", "appfutura",

  "naukrigulf", "naukri", "bayt", "jobstreet", "hiredly", "internshala", "ambitionbox", "wellfound", "michaelpage", "randstad", "adecco",
  "robertwalters", "pagepersonnel", "foundit", "timesjobs", "ycombinator", "techstars", "seedcamp", "tracxn", "dealroom", "hub71", "nasscom",
  "ventureintelligence", "angellist", "angellistindia", "startupblink", "topstartups", "producthunt", "betalist", "yourstory", "inc42", "vccircle", "sifted",
  "gulfnews", "khaleejtimes", "techround", "timesofindia", "hindustantimes", "livemint", "economictimes", "moneycontrol", "straitstimes", "scmp", "zawya",
  "spotify", "soundcloud", "vimeo", "stackexchange", "stackoverflow", "podbean", "buzzsprout", "ashbyhq", "smartrecruiters", "bamboohr",
  "myworkdayjobs", "icims", "jobvite", "teamtailor", "weworkremotely", "remoteok", "wuzzuf", "monsterindia",
];

/** Brands whose label STARTS with the name in every country variant (builtin.com, builtinhyderabad.in, builtinaustin.com). */
export const SITE_BRAND_PREFIXES = ["builtin"];

/** Public-suffix first labels of public bodies and schools in any country: gov, gov.uk, gov.my, edu.au, ac.uk, ac.in, mil, gob.mx, gouv.fr, go.jp. */
const PUBLIC_BODY_LABELS = new Set(["gov", "edu", "ac", "mil", "gob", "gouv", "go", "govt"]);

/** True when the host ends in a public-body suffix of any country (parsed with the public suffix list). */
export function isPublicBodyHost(host: string): boolean {
  const suffix = parse(host).publicSuffix ?? "";
  const labels = suffix.split(".");
  const first = labels[0] ?? "";
  if (labels.length === 1) return ["gov", "edu", "mil", "int", "jobs"].includes(first);
  return PUBLIC_BODY_LABELS.has(first);
}

/** Label parts that mark a jobs or recruiting site when they stand as a word of the label (between hyphens or digits). */
const JOB_PARTS = new Set(["job", "jobs", "career", "careers", "hire", "hiring", "recruit", "recruiter", "recruiters", "recruitment", "vacancy", "vacancies", "talent"]);
/** Strings that mark a jobs site wherever they appear in the label (rare inside ordinary names). */
const JOB_SUBSTRINGS = ["jobs", "careers", "recruit", "vacanc"];
/** Endings and beginnings that mark one: gullyhire, fastjob, mycareer, careerfoundry. "shire" (Yorkshire, Cheshire) is never "hire". */
const JOB_SUFFIXES = ["job", "hire", "hiring", "career", "talent"];
const JOB_PREFIXES = ["career", "talent"];

const PARTS_SPLIT = /[^a-z]+/;

/**
 * A registrable label that reads as a job site, recruiter, news site or startup directory, by its words:
 * fintechjobsuae, gullyhire, venturecapitalcareers, gulfnews, topstartups. Honest names pass: yorkshire-dental, joblingdental, newsome-dental.
 */
export function labelLooksLikeNonCompany(label: string): boolean {
  const l = label.toLowerCase();
  if (!l) return false;
  const parts = l.split(PARTS_SPLIT).filter(Boolean);
  if (parts.some((p) => JOB_PARTS.has(p) || p === "directory" || p === "directories" || p === "listings" || p === "rankings" || p === "news" || p === "startups" || p === "accelerator" || p === "incubator")) return true;
  if (JOB_SUBSTRINGS.some((s) => l.includes(s))) return true;
  if (JOB_SUFFIXES.some((s) => l.endsWith(s) && !(s === "hire" && l.endsWith("shire")))) return true;
  if (JOB_PREFIXES.some((p) => l.startsWith(p))) return true;
  // directories and ecosystem pages: "...news", "...startups", "...startup" at the end, "accelerator" or "incubator" anywhere
  if (l.endsWith("directory") || l.endsWith("news") || l.includes("startups") || l.endsWith("startup") || l.includes("accelerator") || l.includes("incubator")) return true;
  return false;
}

const JOB_PATH_SEGMENTS = new Set(["jobs", "job", "careers", "career", "vacancies", "vacancy", "apply"]);

/** A URL path that is a jobs page: /jobs, /careers/engineering, /job/123, /vacancies, /apply (whole segments, so /about-us and /jobsite-photos pass). */
export function pathIsJobsPage(pathname: string): boolean {
  return pathname
    .toLowerCase()
    .split("/")
    .filter(Boolean)
    .some((seg) => JOB_PATH_SEGMENTS.has(seg));
}

// ---------------------------------------------------------------------------------------------------------------------
// Title and snippet cues: "an article or a list, not a company"
// ---------------------------------------------------------------------------------------------------------------------

/** Whole-title cues. The number forms need digits or a number word so a company called "Top Dental" is not caught. */
const NUMBER = "(?:\\d{1,4}|ten|twenty|thirty|fifty|hundred)";
const TITLE_CUES: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "top-n", re: new RegExp(`^(?:the )?top ${NUMBER}\\b`, "i") },
  { name: "best-n", re: new RegExp(`^(?:the )?best ${NUMBER}\\b`, "i") },
  { name: "n-best", re: new RegExp(`^(?:the )?${NUMBER} (?:best|top|leading|biggest|most)\\b`, "i") },
  { name: "how-to", re: /^how (?:to|do|can|does)\b/i },
  { name: "guide-start", re: /^(?:the |a |an |your |our )?(?:complete |ultimate |beginner'?s? |essential |definitive )?guide(?: (?:to|for|on)\b|\s*:)/i },
  { name: "guide-to", re: /\bguide to\b|\b(?:complete|ultimate|beginner'?s?|essential|definitive) guide\b/i },
  { name: "year-guide", re: /\b20\d{2}\b.{0,40}\bguide\b|\bguide\b.{0,40}\b20\d{2}\b/i },
  { name: "versus", re: /\svs\.?\s|\sversus\s/i },
  { name: "pros-cons", re: /\bpros and cons\b/i },
  { name: "ways-to", re: /\b(?:\d+ )?ways to\b/i },
  { name: "tips", re: /^(?:\d+ )?(?:top )?tips\b|\b\d+ tips\b/i },
  { name: "jobs-in", re: /^jobs\b|\bjobs in\b|\bjob openings?\b|\bjob vacancies\b|\bjob listings?\b/i },
  { name: "careers-at", re: /^careers? (?:at|with|in)\b/i },
  { name: "we-are-hiring-page", re: /^we(?:'re| are) hiring\b|^now hiring\b|^hiring now\b/i },
  { name: "podcast", re: /\bpodcast\b/i },
  { name: "episode", re: /\bepisode\s*\d+\b|^episode\b|\bep\.?\s*\d+\b/i },
  { name: "webinar", re: /\bwebinar\b/i },
  { name: "directory", re: /\bdirectory\b/i },
  { name: "list-of", re: /\blist of\b/i },
  { name: "what-is", re: /^what (?:is|are)\b/i },
];

/** Snippet cues, anchored at the start: a result whose own description opens like a ranking or a job search. */
const SNIPPET_CUES: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "snippet-top-n", re: new RegExp(`^(?:the )?(?:top|best) ${NUMBER}\\b`, "i") },
  { name: "snippet-find-best", re: /^(?:find|discover|compare|browse|check out|read about|looking for) (?:the )?(?:top|best|all|latest)\b/i },
  { name: "snippet-search-jobs", re: /^(?:search|browse|find|apply (?:to|for)|latest) (?:\d[\d,]* )?(?:jobs|job openings|vacancies)\b/i },
  { name: "snippet-list-of", re: /^(?:a |the )?(?:complete |full |curated )?list of\b/i },
];

/** The name of the cue that makes a result an article, a list or a jobs page, or null for an ordinary company page. */
export function articleOrListCue(title: string, snippet: string): string | null {
  const t = (title ?? "").trim();
  const s = (snippet ?? "").trim();
  for (const c of TITLE_CUES) if (c.re.test(t)) return c.name;
  for (const c of SNIPPET_CUES) if (c.re.test(s)) return c.name;
  return null;
}

/** True for the host or any subdomain of one of BLOCKED_HOSTS. */
export function hostIsBlocked(host: string): boolean {
  return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
}
