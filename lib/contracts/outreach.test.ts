import { describe, expect, it } from "vitest";
import { DashboardSummary } from "./dashboard";
import { DraftView } from "./draft";
import {
  CR015_AUDIT_ACTIONS,
  DraftOutreach,
  MarkSentInput,
  OUTREACH_CHANNELS,
  OUTREACH_CHANNEL_LABEL,
  OUTREACH_CLEARING_OUTCOMES,
  OUTREACH_FILTERS,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_FOLLOW_UP_MAX_DAYS,
  OUTREACH_FOLLOW_UP_QUICK_PICKS,
  OUTREACH_LIST_MAX,
  OUTREACH_NOTHING_SENT_NOTE,
  OUTREACH_OUTCOMES,
  OUTREACH_OUTCOME_LABEL,
  OUTREACH_SENT_DATE_MESSAGE,
  OUTREACH_SENT_ON_MAX_PAST_DAYS,
  OutreachList,
  OutreachMessageView,
  OutreachNumbers,
  OutreachQuery,
  SetFollowUpInput,
  SetOutcomeInput,
  linkedinCompanySearchUrl,
  replyRate,
} from "./outreach";
import { CompanyStatus } from "./status";

const ID = "aaaaaaaa-0000-4000-8000-000000000001";
const view = (over: Record<string, unknown> = {}) => ({
  id: ID,
  draft_id: "bbbbbbbb-0000-4000-8000-000000000002",
  company_id: "cccccccc-0000-4000-8000-000000000003",
  company_name: "Marigold Dental",
  domain: "marigold.example",
  country: "GB",
  channel: "email",
  sent_on: "2026-12-15",
  sent_by_you: true,
  outcome: null,
  outcome_at: null,
  follow_up_on: "2026-12-18",
  follow_up_due: false,
  company_note: null,
  can_update: true,
  created_at: "2026-12-15T09:00:00.000Z",
  ...over,
});

describe("outreach values", () => {
  it("has the two channels, the four outcomes and the three filters of the kickoff", () => {
    expect([...OUTREACH_CHANNELS]).toEqual(["email", "linkedin"]);
    expect([...OUTREACH_OUTCOMES]).toEqual(["REPLIED", "MEETING", "NO_REPLY", "BOUNCED"]);
    expect([...OUTREACH_FILTERS]).toEqual(["all", "no_outcome", "due"]);
    expect([...OUTREACH_FOLLOW_UP_QUICK_PICKS]).toEqual([3, 5, 7]);
  });

  it("a reply, a meeting and a bounce end the reminders; no reply does not", () => {
    expect([...OUTREACH_CLEARING_OUTCOMES]).toEqual(["REPLIED", "MEETING", "BOUNCED"]);
    expect(OUTREACH_CLEARING_OUTCOMES).not.toContain("NO_REPLY");
  });

  it("has a plain label for every channel and outcome, and the date limits the messages quote", () => {
    for (const o of OUTREACH_OUTCOMES) expect(OUTREACH_OUTCOME_LABEL[o].length).toBeGreaterThan(2);
    for (const c of OUTREACH_CHANNELS) expect(OUTREACH_CHANNEL_LABEL[c].length).toBeGreaterThan(2);
    expect(OUTREACH_SENT_DATE_MESSAGE).toContain(String(OUTREACH_SENT_ON_MAX_PAST_DAYS));
    expect(OUTREACH_FOLLOW_UP_DATE_MESSAGE).toContain(String(OUTREACH_FOLLOW_UP_MAX_DAYS));
    expect(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE).toMatch(/Clear the outcome first/);
    expect(OUTREACH_NOTHING_SENT_NOTE).toMatch(/Nothing is sent/);
    expect(OUTREACH_LIST_MAX).toBe(500);
  });

  it("names the three audit actions of phase A", () => {
    expect([...CR015_AUDIT_ACTIONS]).toEqual(["OUTREACH_MARKED_SENT", "OUTREACH_OUTCOME_SET", "OUTREACH_FOLLOW_UP_SET"]);
  });
});

describe("MarkSentInput", () => {
  it("needs a channel; the sent date and the follow-up date are optional and the follow-up may be null", () => {
    expect(MarkSentInput.safeParse({ channel: "email" }).success).toBe(true);
    expect(MarkSentInput.safeParse({ channel: "linkedin", sent_on: "2026-12-10", follow_up_on: "2026-12-17" }).success).toBe(true);
    expect(MarkSentInput.safeParse({ channel: "email", follow_up_on: null }).success).toBe(true);
    expect(MarkSentInput.safeParse({}).success).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "sms" }).success).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "EMAIL" }).success).toBe(false);
  });

  it("refuses a date that is not a calendar date, and any field it does not know (nothing about a person)", () => {
    for (const sent_on of ["15/12/2026", "2026-13-01", "2026-02-30", "yesterday", "", "2026-12-15T09:00:00Z"]) expect(MarkSentInput.safeParse({ channel: "email", sent_on }).success, sent_on).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "email", follow_up_on: "soon" }).success).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "email", contact_name: "Jane Doe" }).success).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "email", linkedin_url: "https://www.linkedin.com/in/jane" }).success).toBe(false);
    expect(MarkSentInput.safeParse({ channel: "email", user_id: ID }).success).toBe(false);
  });
});

describe("SetOutcomeInput and SetFollowUpInput", () => {
  it("an outcome is one of the four or null (none yet); nothing else", () => {
    for (const outcome of [...OUTREACH_OUTCOMES, null]) expect(SetOutcomeInput.safeParse({ outcome }).success, String(outcome)).toBe(true);
    expect(SetOutcomeInput.safeParse({ outcome: "SENT" }).success).toBe(false);
    expect(SetOutcomeInput.safeParse({ outcome: "replied" }).success).toBe(false);
    expect(SetOutcomeInput.safeParse({}).success).toBe(false);
    expect(SetOutcomeInput.safeParse({ outcome: "REPLIED", note: "x" }).success).toBe(false);
  });

  it("a follow-up is a calendar date or null (clear); it must be present", () => {
    expect(SetFollowUpInput.safeParse({ follow_up_on: "2026-12-20" }).success).toBe(true);
    expect(SetFollowUpInput.safeParse({ follow_up_on: null }).success).toBe(true);
    expect(SetFollowUpInput.safeParse({}).success).toBe(false);
    expect(SetFollowUpInput.safeParse({ follow_up_on: "2026-12-32" }).success).toBe(false);
    expect(SetFollowUpInput.safeParse({ follow_up_on: "2026-12-20", extra: 1 }).success).toBe(false);
  });
});

describe("OutreachQuery", () => {
  it("defaults to all and accepts the three filters only", () => {
    expect(OutreachQuery.parse({}).filter).toBe("all");
    for (const filter of OUTREACH_FILTERS) expect(OutreachQuery.parse({ filter }).filter).toBe(filter);
    expect(OutreachQuery.safeParse({ filter: "replied" }).success).toBe(false);
    expect(OutreachQuery.safeParse({ filter: "" }).success).toBe(false);
  });
});

describe("views", () => {
  it("an outreach message carries no user id and no message text, and its dates are plain", () => {
    const parsed = OutreachMessageView.parse(view());
    expect(Object.keys(parsed).sort()).toEqual(
      ["can_update", "channel", "company_id", "company_name", "company_note", "country", "created_at", "domain", "draft_id", "follow_up_due", "follow_up_on", "id", "outcome", "outcome_at", "sent_by_you", "sent_on"].sort(),
    );
    expect(OutreachMessageView.safeParse(view({ sent_on: "2026-12-15T09:00:00.000Z" })).success).toBe(false);
    expect(OutreachMessageView.safeParse(view({ country: "GBR" })).success).toBe(false);
    expect(OutreachMessageView.safeParse(view({ outcome: "SENT" })).success).toBe(false);
    expect(OutreachMessageView.safeParse(view({ company_note: "DUPLICATE" })).success).toBe(false);
    for (const company_note of [null, "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD"]) expect(OutreachMessageView.safeParse(view({ company_note })).success, String(company_note)).toBe(true);
  });

  it("the list is at most OUTREACH_LIST_MAX long and has the three counts", () => {
    const counts = { all: 1, no_outcome: 1, due: 0 };
    expect(OutreachList.safeParse({ items: [view()], counts }).success).toBe(true);
    expect(OutreachList.safeParse({ items: Array.from({ length: OUTREACH_LIST_MAX + 1 }, () => view()), counts }).success).toBe(false);
    expect(OutreachList.safeParse({ items: [], counts: { all: 0, no_outcome: 0 } }).success).toBe(false);
    expect(OutreachList.safeParse({ items: [], counts: { all: -1, no_outcome: 0, due: 0 } }).success).toBe(false);
  });

  it("DraftOutreach says whether the draft can be marked, why not, and the message when it is marked", () => {
    expect(DraftOutreach.safeParse({ can_mark_sent: true, blocked_reason: null, sent: null }).success).toBe(true);
    expect(DraftOutreach.safeParse({ can_mark_sent: false, blocked_reason: "This company is on hold.", sent: view() }).success).toBe(true);
    expect(DraftOutreach.safeParse({ can_mark_sent: true, blocked_reason: null }).success).toBe(false);
  });

  it("DraftView.outreach and DashboardSummary.outreach are optional (answers written before CR-015 still parse)", () => {
    expect(DraftView.shape.outreach.safeParse(undefined).success).toBe(true);
    expect(DraftView.shape.outreach.safeParse({ can_mark_sent: false, blocked_reason: null, sent: null }).success).toBe(true);
    const byStatus = Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<string, number>;
    const summary = { companies_by_status: { ...byStatus, RESEARCHED: 4 }, companies_total: 4, holds_open: 0, research_active: 0, as_of: "2026-12-15T09:00:00.000Z" };
    expect(DashboardSummary.safeParse(summary).success).toBe(true);
    const numbers = { leads_total: 4, contacted: 3, replied: 2, meetings: 1, follow_ups_due: 1 };
    expect(DashboardSummary.parse({ ...summary, outreach: numbers }).outreach).toEqual(numbers);
    expect(DashboardSummary.safeParse({ ...summary, outreach: { ...numbers, contacted: -1 } }).success).toBe(false);
  });

  it("the numbers are whole and not negative", () => {
    expect(OutreachNumbers.safeParse({ leads_total: 0, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 }).success).toBe(true);
    expect(OutreachNumbers.safeParse({ leads_total: 1.5, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 }).success).toBe(false);
    expect(OutreachNumbers.safeParse({ leads_total: 1, contacted: 0, replied: 0, meetings: 0 }).success).toBe(false);
  });
});

describe("replyRate (replied divided by contacted, percent, one decimal)", () => {
  it("is null when nothing was contacted", () => {
    expect(replyRate({ contacted: 0, replied: 0 })).toBeNull();
    expect(replyRate({ contacted: -1, replied: 0 })).toBeNull();
  });

  it("divides replied by contacted and rounds to one decimal", () => {
    expect(replyRate({ contacted: 5, replied: 0 })).toBe(0);
    expect(replyRate({ contacted: 4, replied: 1 })).toBe(25);
    expect(replyRate({ contacted: 3, replied: 1 })).toBe(33.3);
    expect(replyRate({ contacted: 3, replied: 2 })).toBe(66.7);
    expect(replyRate({ contacted: 8, replied: 1 })).toBe(12.5);
    expect(replyRate({ contacted: 7, replied: 7 })).toBe(100);
    expect(replyRate({ contacted: 1000, replied: 1 })).toBe(0.1);
  });
});

describe("linkedinCompanySearchUrl (decision 6: a plain link the person opens; only the company name is in it)", () => {
  const keywordsOf = (url: string) => new URL(url).searchParams.get("keywords");

  it("is a LinkedIn company search with the name as the only parameter", () => {
    const url = linkedinCompanySearchUrl("Marigold Dental");
    expect(url).toBe("https://www.linkedin.com/search/results/companies/?keywords=Marigold%20Dental");
    const u = new URL(url);
    expect(u.origin).toBe("https://www.linkedin.com");
    expect(u.pathname).toBe("/search/results/companies/");
    expect([...u.searchParams.keys()]).toEqual(["keywords"]);
    expect(u.hash).toBe("");
  });

  it("encodes special characters, so a name can never add a parameter, a path or another host", () => {
    for (const name of ["Smith & Sons", "A+B Ltd", "100% Pure", "What?# Ltd", "Foo/Bar", "Dupont \"Quoted\" S.A.", "O'Brien & Co", "Zoë Müller GmbH", "東京 Dental", "a=b;c"]) {
      const url = linkedinCompanySearchUrl(name);
      const u = new URL(url);
      expect(u.origin, name).toBe("https://www.linkedin.com");
      expect(u.pathname, name).toBe("/search/results/companies/");
      expect([...u.searchParams.keys()], name).toEqual(["keywords"]);
      expect(keywordsOf(url), name).toBe(name);
      expect(url.slice("https://www.linkedin.com/search/results/companies/?keywords=".length), name).not.toMatch(/[ &#?/"+=;]/); // an apostrophe may stay: it is legal in a query value and cannot end it
    }
  });

  it("a name that looks like a parameter or an address stays inside keywords", () => {
    const hostile = linkedinCompanySearchUrl("x&keywords=evil&redirect=https://evil.example/#frag");
    expect([...new URL(hostile).searchParams.keys()]).toEqual(["keywords"]);
    expect(new URL(hostile).hostname).toBe("www.linkedin.com");
    expect(keywordsOf(hostile)).toBe("x&keywords=evil&redirect=https://evil.example/#frag");
    expect(hostile).not.toContain("redirect=https");
  });

  it("trims, collapses white space and keeps at most 120 characters of the name", () => {
    expect(keywordsOf(linkedinCompanySearchUrl("  Marigold \n  Dental\t Ltd  "))).toBe("Marigold Dental Ltd");
    expect(keywordsOf(linkedinCompanySearchUrl("x".repeat(500)))).toBe("x".repeat(120));
    expect(linkedinCompanySearchUrl("")).toBe("https://www.linkedin.com/search/results/companies/?keywords=");
  });

  it("holds nothing but the name: no domain, no address, no contact", () => {
    const url = linkedinCompanySearchUrl("Marigold Dental");
    expect(url).not.toMatch(/marigold\.example|@|\/in\//);
  });
});
