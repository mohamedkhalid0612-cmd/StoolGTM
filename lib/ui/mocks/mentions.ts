/**
 * msw handler for GET /api/companies/:id/mentions (route table: lib/contracts/mentions.ts) and the scripted mentions behind it.
 * The company's domain picks the scenario (the mock never searches anything):
 *   empty...      searched, nothing public found
 *   skipped...    the step did not run ("Public search is not set up yet")
 *   failed...     the step hit an error: searched false with a message, website links still listed
 *   linksonly...  social links from the site, no mentions
 *   anything else social links and mentions on several platforms
 * A company that does not exist (or is another organization's) is a plain 404; before any finished run there is nothing yet.
 */
import { http, HttpResponse } from "msw";
import type { CompanyDetail } from "@/lib/contracts/company";
import { MENTION_SNIPPET_MAX, type Mention, type MentionList, type MentionPlatform } from "@/lib/contracts/mentions";
import type { MockDb } from "./state";

export type MentionsScenario = "empty" | "skipped" | "failed" | "linksonly" | "full";

export function mentionsScenarioFor(domain: string): MentionsScenario {
  const d = domain.toLowerCase();
  if (d.includes("empty") || d.includes("nothing")) return "empty";
  if (d.includes("skipped")) return "skipped";
  if (d.includes("failed")) return "failed";
  if (d.includes("linksonly")) return "linksonly";
  return "full";
}

const NOW = "2026-11-25T09:30:00.000Z";
const RUN_ID = "run_mock_mentions";

function mention(company: CompanyDetail, n: number, platform: MentionPlatform, url: string, title: string, snippet: string): Mention {
  return { id: `men_${n}`, company_id: company.id, run_id: RUN_ID, platform, source_url: url, title, snippet: snippet.slice(0, MENTION_SNIPPET_MAX), retrieved_at: NOW };
}

export function buildMentions(company: CompanyDetail): MentionList {
  const s = mentionsScenarioFor(company.domain);
  const name = company.name;
  const slug = company.domain.split(".")[0] ?? "company";
  if (s === "skipped") return { run_id: RUN_ID, searched: false, social_links: [], mentions: [], message: "Public search is not set up yet" };
  if (s === "empty") return { run_id: RUN_ID, searched: true, social_links: [], mentions: [], message: null };
  const social_links = [
    { platform: "LINKEDIN" as const, url: `https://www.linkedin.com/company/${slug}`, found_on: `https://${company.domain}/` },
    { platform: "X" as const, url: `https://x.com/${slug}`, found_on: `https://${company.domain}/contact` },
    { platform: "YOUTUBE" as const, url: `https://www.youtube.com/@${slug}`, found_on: `https://${company.domain}/` },
  ];
  if (s === "failed") return { run_id: RUN_ID, searched: false, social_links, mentions: [], message: "Public search did not answer this time. The website research is not affected." };
  if (s === "linksonly") return { run_id: RUN_ID, searched: true, social_links, mentions: [], message: null };
  return {
    run_id: RUN_ID,
    searched: true,
    social_links,
    message: null,
    mentions: [
      mention(company, 1, "LINKEDIN", `https://www.linkedin.com/company/${slug}`, `${name} | LinkedIn`, `${name} is a logistics company. 120 employees. Road freight and warehousing across the UK. Follow us for news and vacancies.`),
      mention(company, 2, "LINKEDIN", `https://www.linkedin.com/company/${slug}/jobs`, `${name} jobs | LinkedIn`, `Open roles at ${name}: HGV driver, warehouse operative, transport planner.`),
      mention(company, 3, "INSTAGRAM", `https://www.instagram.com/${slug}/`, `${name} (@${slug}) on Instagram`, `Photos from our new depot and the team. ${name}, moving the UK since 1998.`),
      mention(company, 4, "X", `https://x.com/${slug}`, `${name} (@${slug}) / X`, `Delivery updates and company news from ${name}.`),
      mention(company, 5, "NEWS", "https://www.example-news.test/business/2026/10/depot-opening", `${name} opens a new depot`, `${name} said on Tuesday it will open a new regional depot next spring, adding about 40 jobs. <b>Not bold</b> & "quoted" text stays plain.`),
      mention(company, 6, "NEWS", "https://trade-press.example/articles/fleet-electric", `${name} adds electric vans to its fleet`, "The firm has ordered 25 electric vans as part of its plan to cut emissions."),
      mention(company, 7, "WEB", "https://blog.partner.example/case-study", `Case study: how ${name} cut delivery times`, `A short case study from a software partner describing how ${name} planned its routes.`),
    ],
  };
}

export function mentionsHandlers(db: MockDb) {
  const fail = (status: number, code: string, message: string) => HttpResponse.json({ error: { code, message } }, { status });
  return [
    http.get("*/api/companies/:id/mentions", ({ params }) => {
      if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
      if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return fail(404, "NOT_FOUND", "We could not find that.");
      const finished = db.runs.some((r) => r.company_id === company.id && ["RESEARCHED", "NO_EVIDENCE", "NEEDS_RESOLUTION"].includes(r.status));
      if (!finished) return HttpResponse.json({ run_id: null, searched: false, social_links: [], mentions: [], message: null } satisfies MentionList);
      return HttpResponse.json(buildMentions(company));
    }),
  ];
}
