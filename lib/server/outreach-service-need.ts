import { hasPhrase } from "@/lib/research/discovery/text";
import { hasInjection } from "@/lib/research/injection";

type ServiceNeedSource = { url: string; details: string; source: "linkedin" | "company" };

const REQUEST = /\b(?:looking (?:for|to (?:hire|partner|work|connect|collaborate))|seek(?:ing|s)?|(?:need|needs|require|requires) (?:a|an|external|outside)|(?:exploring|inviting|requesting) (?:partnerships?|proposals?|bids?)|request for proposals|rfp)\b/i;
const EXTERNAL = /\b(?:agenc(?:y|ies)|vendor(?:s)?|consultanc(?:y|ies)|consultants?|contractors?|freelancers?|partners?|external|outside|outsourc\w*|staff augmentation|request for proposals|rfp)\b/i;
const UNCONFIRMED = /\b(?:if (?:(?:you|your company) (?:are|is|were|need|want|look|seek)|you['’]re)|in[- ]house|full[- ]time|on behalf of|(?:our|a) (?:client|customer|portfolio company)|(?:no longer|not currently|not|never)\s+(?:\w+\s+){0,3}(?:looking|seeking|need|require)|(?:already|previously) (?:hired|selected|partnered)|used to look|were (?:looking|seeking)|(?:do|does) not need|(?:don't|doesn't) need)\b/i;
const SERVICES = [
  { offered: /\b(?:digital marketing|growth marketing|seo|performance marketing|lead generation)\b/i, requested: /\b(?:digital marketing|marketing agenc(?:y|ies)|growth (?:marketing|agenc(?:y|ies))|marketing (?:and growth )?agenc(?:y|ies)|marketing partner|seo|paid (?:ads|campaigns|acquisition)|lead generation)\b/i },
  { offered: /\b(?:brand(?:ing)?|identity)\b/i, requested: /\b(?:branding|rebrand(?:ing)?|brand (?:identity|positioning|strategy))\b/i },
  { offered: /\b(?:ai agents?|automation)\b/i, requested: /\b(?:ai agents?|(?:ai |workflow |process )?automation)\b/i },
  { offered: /\b(?:staff augmentation|outsourc\w*|staffing)\b/i, requested: /\b(?:staff augmentation|outsourc\w*|staffing partner|contract developers?)\b/i },
];

export function findOutreachServiceNeed(evidence: readonly ServiceNeedSource[], offerings: readonly string[], companyName: string) {
  for (const item of evidence) {
    if (hasInjection(item.details)) continue;
    for (const sentence of item.details.split(/(?<=[.!?;])\s+/)) {
      if (!REQUEST.test(sentence) || !EXTERNAL.test(sentence) || UNCONFIRMED.test(sentence)) continue;
      const ownRequest = /\b(?:we|our|i)\b/i.test(sentence) ||
        companyName.split("/").some((name) => hasPhrase(sentence, name));
      if (!ownRequest) continue;
      const offering = offerings.find((value) => hasPhrase(sentence, value) ||
        SERVICES.some(({ offered, requested }) => offered.test(value) && requested.test(sentence)));
      if (offering) return { offering, source_url: item.url, source: item.source };
    }
  }
  return null;
}
