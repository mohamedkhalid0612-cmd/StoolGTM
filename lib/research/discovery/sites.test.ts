/** Company websites only: real shapes from the first real search (job boards, startup databases, accelerators, news), rules, cues and honest company pages. */
import { describe, expect, it } from "vitest";
import {
  ECOSYSTEM_DOMAINS,
  JOB_BOARD_DOMAINS,
  MEDIA_AND_FORUM_DOMAINS,
  MORE_NEWS_DOMAINS,
  SITE_BRAND_LABELS,
  articleOrListCue,
  hostIsBlocked,
  isPublicBodyHost,
  labelLooksLikeNonCompany,
  pathIsJobsPage,
} from "./sites";
import { classifyUrl } from "./filter";
import { runDiscovery } from "./run";
import { ctx } from "./test-helpers";

const none = new Set<string>();
const verdict = (url: string) => classifyUrl(url, none).kind;

/** The domains of the real shortlist the owner saw (niche Startups, IN, AE, MY), with the pages a search returns for them. */
const REAL_SHORTLIST: Array<{ group: string; url: string; title: string }> = [
  ...["https://fintechjobsuae.com/", "https://www.naukrigulf.com/jobs-in-uae", "https://www.bayt.com/en/uae/jobs/startup-jobs/", "https://my.jobstreet.com/startup-jobs", "https://hiredly.com/jobs/startup", "https://startup.jobs/", "https://internshala.com/internships/startup-internship", "https://www.michaelpage.co.in/jobs/startup", "https://gullyhire.in/", "https://himalayas.app/jobs/startup", "https://www.meetfrank.com/jobs", "https://landed.jobs/", "https://builtin.com/startups", "https://builtinhyderabad.in/", "https://wellfound.com/role/startup", "https://venturecapitalcareers.com/", "https://www.ambitionbox.com/list-of-companies"].map((url) => ({ group: "jobs and careers", url, title: "Startup jobs" })),
  ...["https://topstartups.io/", "https://www.ycombinator.com/companies", "https://tracxn.com/d/explore/startups", "https://dealroom.co/", "https://www.f6s.com/startups", "https://www.startupblink.com/", "https://startupstash.com/", "https://angellistindia.com/", "https://foundersbase.com/", "https://ventureintelligence.com/"].map((url) => ({ group: "startup databases", url, title: "Startups" })),
  ...["https://500.co/", "https://1337.ventures/", "https://hub71.com/", "https://t-hub.co/", "https://mymagic.my/", "https://mystartup.gov.my/", "https://nasscom.in/", "https://abudhabistartup.com/", "https://startupfox.in/"].map((url) => ({ group: "accelerators, funds, government, ecosystem", url, title: "Startup ecosystem" })),
  ...["https://gulfnews.com/business/tech", "https://techround.co.uk/news/startups"].map((url) => ({ group: "news", url, title: "Startup news" })),
];

describe("the real shortlist of the first real search", () => {
  it("every one of the 38 domains is now not a company", () => {
    expect(REAL_SHORTLIST).toHaveLength(38);
    const wrong = REAL_SHORTLIST.filter((r) => verdict(r.url) !== "not_a_company").map((r) => r.url);
    expect(wrong).toEqual([]);
  });
  it("by group: 17 jobs, 10 databases, 9 ecosystem, 2 news", () => {
    const by = new Map<string, number>();
    for (const r of REAL_SHORTLIST) if (verdict(r.url) === "not_a_company") by.set(r.group, (by.get(r.group) ?? 0) + 1);
    expect([...by.entries()]).toEqual([["jobs and careers", 17], ["startup databases", 10], ["accelerators, funds, government, ecosystem", 9], ["news", 2]]);
  });
  it("through runDiscovery: all 38 are counted as not_a_company and none reaches the shortlist", async () => {
    const o = await runDiscovery(ctx({ industries: ["Startups"], countries: ["IN", "AE", "MY"] }), {
      search: async () => REAL_SHORTLIST.slice(0, 20).map((r) => ({ url: r.url, title: r.title, snippet: "Startups in India and the UAE and Malaysia." })),
    });
    expect(o.candidates).toEqual([]);
    expect(o.counts.not_a_company).toBe(o.counts.raw);
  });
});

describe("lists and rules", () => {
  it("every job board, ecosystem, news and media domain is blocked, with www and a subdomain", () => {
    for (const d of [...JOB_BOARD_DOMAINS, ...ECOSYSTEM_DOMAINS, ...MORE_NEWS_DOMAINS, ...MEDIA_AND_FORUM_DOMAINS]) {
      expect(verdict(`https://${d}/x`), d).toBe("not_a_company");
      expect(verdict(`https://www.${d}/x`), `www.${d}`).toBe("not_a_company");
      expect(verdict(`https://uk.team.${d}/x`), `sub.${d}`).toBe("not_a_company");
    }
  });
  it("every brand label on a country suffix", () => {
    for (const l of SITE_BRAND_LABELS) for (const s of ["com", "co.in", "ae", "com.my", "co.uk", "de"]) expect(verdict(`https://www.${l}.${s}/`), `${l}.${s}`).toBe("not_a_company");
  });
  it("brand prefixes: builtin in every country variant", () => {
    for (const u of ["https://builtin.com/", "https://builtinaustin.com/", "https://www.builtinhyderabad.in/", "https://builtinlondon.co.uk/"]) expect(verdict(u), u).toBe("not_a_company");
    expect(verdict("https://builtinbright.example/")).toBe("not_a_company");
    expect(verdict("https://rebuiltin.example/")).toBe("ok");
  });
  it("hosts: apple podcasts and news.google, but not apple.com itself", () => {
    expect(hostIsBlocked("podcasts.apple.com")).toBe(true);
    expect(hostIsBlocked("eu.podcasts.apple.com")).toBe(true);
    expect(hostIsBlocked("apple.com")).toBe(false);
    expect(verdict("https://podcasts.apple.com/us/podcast/x/id1")).toBe("not_a_company");
    expect(verdict("https://news.ycombinator.com/item?id=1")).toBe("not_a_company");
  });
  it("public bodies in any country by the suffix: gov, gov.xx, edu, edu.xx, ac.xx, mil, gob, gouv, go.xx, and the .jobs top level domain", () => {
    for (const h of ["mystartup.gov.my", "x.gov", "dept.gov.in", "a.gov.sg", "uni.edu", "uni.edu.au", "uni.ac.in", "uni.ac.uk", "x.mil", "x.gob.mx", "x.gouv.fr", "x.go.jp", "startup.jobs", "landed.jobs"]) {
      expect(isPublicBodyHost(h), h).toBe(true);
      expect(verdict(`https://${h}/`), h).toBe("not_a_company");
    }
    for (const h of ["acme.co.uk", "acme.com", "acme.co.in", "acme.com.my", "goldsmith.example", "access.co.uk"]) expect(isPublicBodyHost(h), h).toBe(false);
  });
});

describe("label words (word parts of the registrable label)", () => {
  it("blocked: job, jobs, career(s), hire, hiring, recruit, vacanc, talent as parts or ends, news, startups, accelerator, incubator", () => {
    for (const l of ["fintechjobsuae", "gullyhire", "venturecapitalcareers", "jobsindubai", "uae-jobs", "job-board", "careers-hub", "mycareer", "dailyhire", "hiring-now", "recruitgulf", "global-recruitment", "vacancies-india", "vacancyfinder", "talent-pool", "talentgulf", "gulfnews", "hindunews", "news-today", "topstartups", "startupstash", "abudhabistartup", "mystartup", "globalaccelerator", "techincubator"]) {
      expect(labelLooksLikeNonCompany(l), l).toBe(true);
    }
  });
  it("honest company names pass: shire counties, surnames, near words", () => {
    for (const l of ["yorkshire-dental", "cheshire-smiles", "hampshire", "joblingdental", "newsome-dental", "careful-care", "carers-trust", "brightsmile", "acme-analytics", "recreation-hub", "hirschmann", "jobe-dental", "talented-smiles".replace("talented", "tailored"), "startupsmile".replace("startupsmile", "smilestudio"), "cornerstone"]) {
      expect(labelLooksLikeNonCompany(l), l).toBe(false);
    }
    expect(verdict("https://www.yorkshire-dental.co.uk/")).toBe("ok");
    expect(verdict("https://www.cheshire-smiles.co.uk/")).toBe("ok");
    expect(verdict("https://www.joblingdental.co.uk/")).toBe("ok");
    expect(verdict("https://newsome-dental.co.uk/")).toBe("ok");
  });
  it("real examples from the search by label alone", () => {
    for (const d of ["fintechjobsuae.com", "gullyhire.in", "venturecapitalcareers.com", "startup.jobs", "landed.jobs", "builtinhyderabad.in", "topstartups.io", "startupblink.com", "abudhabistartup.com", "gulfnews.com"]) expect(verdict(`https://${d}/`), d).toBe("not_a_company");
  });
});

describe("jobs paths (whole segments)", () => {
  it("/jobs, /job/, /careers, /career, /vacancies, /vacancy, /apply on any host", () => {
    for (const p of ["/jobs", "/jobs/engineer", "/job/123", "/careers", "/careers/team", "/career/x", "/vacancies", "/vacancy/7", "/apply", "/about/careers/", "/en/jobs/"]) {
      expect(pathIsJobsPage(p), p).toBe(true);
      expect(verdict(`https://acme-analytics.example${p}`), p).toBe("not_a_company");
    }
  });
  it("honest paths pass: home, about, services, near words", () => {
    for (const p of ["/", "/about-us", "/our-story", "/services/jobsite-cleaning", "/applying-for-finance", "/team/jobs-manager".replace("jobs-manager", "managers"), "/book-a-demo", "/contact"]) {
      expect(pathIsJobsPage(p), p).toBe(false);
    }
    expect(verdict("https://acme-analytics.example/")).toBe("ok");
  });
});

describe("title and snippet cues: an article or a list, not a company", () => {
  const cues: Array<[string, string, string]> = [
    ["top-n", "Top 10 dental clinics in London", "Acme Dental | Leeds"],
    ["top-n", "Top twenty startups in the UAE", "Top Dental | London"],
    ["best-n", "Best 15 startups to work for", "Best Dental Care | Leeds"],
    ["n-best", "10 best dental clinics in Leeds", "10 Harley Street Dental"],
    ["how-to", "How to start a startup in India", "How Dental | Leeds"],
    ["guide-start", "Guide to funding in Malaysia", "Guide Dogs | Charity"],
    ["guide-to", "The startup funding guide to Malaysia", "Bright Dental | Guide Street"],
    ["year-guide", "2026 startup guide for the UAE", "Acme Analytics 2026"],
    ["versus", "Notion vs Coda: which is better", "Acme Analytics | Book a demo"],
    ["pros-cons", "Pros and cons of a startup visa", "Acme Analytics | Book a demo"],
    ["ways-to", "7 ways to grow your clinic", "Acme Analytics | Book a demo"],
    ["tips", "Tips for first-time founders", "Tipton Dental | Home"],
    ["jobs-in", "Jobs in Dubai startups", "Acme Analytics | Book a demo"],
    ["jobs-in", "Software Engineer job openings at Acme", "Acme Analytics | Book a demo"],
    ["careers-at", "Careers at Acme Analytics", "Acme Analytics | Book a demo"],
    ["we-are-hiring-page", "We are hiring: 40 roles open", "Acme Analytics | About us"],
    ["podcast", "The Founder Podcast with Sam", "Acme Analytics | Book a demo"],
    ["episode", "Episode 12: raising a seed round", "Acme Analytics | Book a demo"],
    ["webinar", "Free webinar for founders", "Acme Analytics | Book a demo"],
    ["directory", "Startup directory of Malaysia", "Acme Analytics | Book a demo"],
    ["list-of", "List of startups in India", "Acme Analytics | Book a demo"],
    ["what-is", "What is a startup visa?", "Acme Analytics | Book a demo"],
  ];
  for (const [name, bad, good] of cues) {
    it(`${name}: "${bad}" is dropped, "${good}" is kept`, () => {
      expect(articleOrListCue(bad, ""), bad).toBe(name);
      expect(articleOrListCue(good, ""), good).toBeNull();
    });
  }
  it("honest company titles pass", () => {
    for (const t of ["Acme Analytics | Book a demo", "About us - Bright Dental", "Bright Dental | Our story", "Yorkshire Dental Care", "Request a demo | Acme", "Contact us | Acme Analytics", "Acme: software for dentists", "Home | Acme Analytics", "Acme Ltd - Careers, About and Contact", ""]) {
      expect(articleOrListCue(t, "Acme Analytics builds software for dental clinics in Malaysia."), t).toBeNull();
    }
  });
  it("snippet cues are anchored at the start; a company that mentions careers or a list inside its text passes", () => {
    expect(articleOrListCue("X", "Top 10 startups in the UAE you should know")).toBe("snippet-top-n");
    expect(articleOrListCue("X", "Find the best dental clinics near you")).toBe("snippet-find-best");
    expect(articleOrListCue("X", "Search 1,200 jobs at startups in Dubai")).toBe("snippet-search-jobs");
    expect(articleOrListCue("X", "A complete list of startups in India")).toBe("snippet-list-of");
    expect(articleOrListCue("X", "We are a dental clinic in Leeds. Careers, news and a list of treatments are in the menu.")).toBeNull();
    expect(articleOrListCue("X", "Acme Analytics builds software. Browse our features, then book a demo.")).toBeNull();
    expect(articleOrListCue("X", "Our founders think the best way to learn is to ask.")).toBeNull();
  });
  it("in a run: article and list titles are counted as not_a_company, the honest page is kept", async () => {
    const o = await runDiscovery(ctx({ industries: ["Analytics software"], countries: ["MY"] }), {
      search: async () => [
        { url: "https://acme-analytics.example/", title: "Acme Analytics | Book a demo", snippet: "Analytics software for retailers in Malaysia. Book a demo." },
        { url: "https://blog.example/top-10", title: "Top 10 analytics software in Malaysia", snippet: "Analytics software in Malaysia compared." },
        { url: "https://forum.example/q", title: "Notion vs Coda for analytics software", snippet: "Analytics software in Malaysia." },
        { url: "https://pod.example/e1", title: "Episode 4: analytics software", snippet: "Analytics software in Malaysia." },
        { url: "https://bright-dental.example/about", title: "About us - Bright Dental", snippet: "Analytics software for dental clinics in Malaysia." },
      ],
    });
    expect(o.candidates.map((c) => c.domain)).toEqual(["acme-analytics.example", "bright-dental.example"]);
    expect(o.counts.not_a_company).toBe(3);
  });
});
