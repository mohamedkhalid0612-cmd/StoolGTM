import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_IN_OTHER_MESSAGE,
  CAMPAIGN_NOT_A_LEAD_MESSAGE,
  type CampaignAddResult,
  type CampaignFunnel,
  type CampaignView,
} from "@/lib/contracts/campaign";
import { CAMPAIGN_NAME_MAX } from "@/lib/contracts/outreach";
import {
  ADD_NEW_COMPANIES_LABEL,
  ARCHIVE_CONFIRM_TEXT,
  CAMPAIGN_CHANNEL_OPTIONS,
  CAMPAIGN_FILTER_VIEW,
  CAMPAIGN_STATUS_WORDS,
  FUNNEL_STEPS,
  addResultWords,
  campaignEmptyWords,
  campaignHref,
  campaignMessagesHref,
  campaignsHref,
  checkCampaignName,
  filterCount,
  funnelNote,
  funnelRows,
  funnelSummary,
  idsToAdd,
  memberCountWords,
  newCompanyIds,
  parseCampaignFilter,
  parseCampaignIdParam,
  plural,
  pruneTicks,
  selectedWords,
  skipSentence,
  tickPage,
  tickState,
  toggleTick,
} from "./campaign";

const ID = "00000000-0000-4000-a000-000000000001";

const funnel = (over: Partial<CampaignFunnel> = {}): CampaignFunnel => ({ companies: 7, researched: 7, draft_ready: 7, approved: 6, sent: 4, replied: 2, meetings: 1, follow_ups_due: 1, ...over });

const view = (over: Partial<CampaignView> = {}): CampaignView => ({
  id: ID,
  name: "Spring logistics push",
  channel: "both",
  status: "ACTIVE",
  created_at: "2026-11-24T09:00:00.000Z",
  archived_at: null,
  funnel: funnel(),
  can_manage: true,
  ...over,
});

describe("addresses and the page filter", () => {
  it("builds the campaign and the sent-messages addresses and escapes the id", () => {
    expect(campaignHref(ID)).toBe(`/campaigns/${ID}`);
    expect(campaignMessagesHref(ID)).toBe(`/outreach?campaign_id=${ID}`);
    expect(campaignHref("a b")).toBe("/campaigns/a%20b");
  });

  it("keeps Active as the page's own default and names the other two filters in the address", () => {
    expect(campaignsHref("active")).toBe("/campaigns");
    expect(campaignsHref("archived")).toBe("/campaigns?status=archived");
    expect(campaignsHref("all")).toBe("/campaigns?status=all");
  });

  it("reads the filter from the address and falls back to Active for anything else", () => {
    expect(parseCampaignFilter("archived")).toBe("archived");
    expect(parseCampaignFilter("all")).toBe("all");
    expect(parseCampaignFilter("active")).toBe("active");
    expect(parseCampaignFilter("ARCHIVED")).toBe("active");
    expect(parseCampaignFilter("nonsense")).toBe("active");
    expect(parseCampaignFilter(null)).toBe("active");
    expect(parseCampaignFilter(undefined)).toBe("active");
  });

  it("reads the campaign of the Outreach address only when it is an id, otherwise shows every message", () => {
    expect(parseCampaignIdParam(ID)).toBe(ID);
    expect(parseCampaignIdParam("not-an-id")).toBeNull();
    expect(parseCampaignIdParam("")).toBeNull();
    expect(parseCampaignIdParam(null)).toBeNull();
    expect(parseCampaignIdParam(undefined)).toBeNull();
  });
});

describe("words for status, channel, counts and empty lists", () => {
  it("says what Active and Archived mean in plain words", () => {
    expect(CAMPAIGN_STATUS_WORDS.ACTIVE.label).toBe("Active");
    expect(CAMPAIGN_STATUS_WORDS.ARCHIVED.label).toBe("Archived");
    expect(CAMPAIGN_STATUS_WORDS.ARCHIVED.description).toContain("keeps its companies and its numbers");
  });

  it("offers the three channels with the contract's labels", () => {
    expect(CAMPAIGN_CHANNEL_OPTIONS.map((o) => o.value)).toEqual(["email", "linkedin", "both"]);
    expect(CAMPAIGN_CHANNEL_OPTIONS.map((o) => o.label)).toEqual(["Email", "LinkedIn", "Email and LinkedIn"]);
  });

  it("says plainly that archiving is final, frees the companies and can not be undone", () => {
    expect(ARCHIVE_CONFIRM_TEXT).toContain("Archiving is final");
    expect(ARCHIVE_CONFIRM_TEXT).toContain("frees its companies");
    expect(ARCHIVE_CONFIRM_TEXT).toContain("cannot reopen it");
  });

  it("pluralises with one rule", () => {
    expect(plural(1, "company", "companies")).toBe("1 company");
    expect(plural(0, "company", "companies")).toBe("0 companies");
    expect(plural(1200, "company", "companies")).toBe("1,200 companies");
  });

  it("counts the pills from the whole organization: All is Active plus Archived", () => {
    const counts = { active: 2, archived: 1 };
    expect(CAMPAIGN_FILTER_VIEW.map((f) => f.label)).toEqual(["Active", "Archived", "All"]);
    expect(filterCount(counts, "active")).toBe(2);
    expect(filterCount(counts, "archived")).toBe(1);
    expect(filterCount(counts, "all")).toBe(3);
  });

  it("explains an empty list for each filter, and for who can act on it", () => {
    expect(campaignEmptyWords("active", { active: 0, archived: 0 }, true)).toMatchObject({ title: "No campaigns yet" });
    expect(campaignEmptyWords("active", { active: 0, archived: 0 }, true).body).toContain("Make a campaign above");
    expect(campaignEmptyWords("active", { active: 0, archived: 0 }, false).body).toContain("A reviewer or admin can make a campaign");
    expect(campaignEmptyWords("archived", { active: 2, archived: 0 }, true).title).toBe("No archived campaigns");
    expect(campaignEmptyWords("active", { active: 0, archived: 3 }, true).title).toBe("No active campaigns");
    expect(campaignEmptyWords("active", { active: 0, archived: 3 }, false).body).toContain("A reviewer or admin can make a new one");
  });
});

describe("the campaign name", () => {
  it("accepts a name and trims it", () => {
    expect(checkCampaignName("  Spring push  ")).toEqual({ ok: true, name: "Spring push" });
  });

  it("refuses an empty or blank name with the contract's sentence", () => {
    expect(checkCampaignName("")).toEqual({ ok: false, message: "Give the campaign a name" });
    expect(checkCampaignName("   ")).toEqual({ ok: false, message: "Give the campaign a name" });
  });

  it("accepts exactly the longest name and refuses one more character", () => {
    expect(checkCampaignName("x".repeat(CAMPAIGN_NAME_MAX)).ok).toBe(true);
    const long = checkCampaignName("x".repeat(CAMPAIGN_NAME_MAX + 1));
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.message).toBe(`Use at most ${CAMPAIGN_NAME_MAX} characters`);
  });
});

describe("the funnel", () => {
  it("lists the eight steps in the order a company moves through them", () => {
    expect(FUNNEL_STEPS.map((s) => s.key)).toEqual(["companies", "researched", "draft_ready", "approved", "sent", "replied", "meetings", "follow_ups_due"]);
    expect(FUNNEL_STEPS).toHaveLength(8);
  });

  it("draws every bar on one scale, never longer than the box", () => {
    const rows = funnelRows(funnel());
    expect(rows).toHaveLength(8);
    expect(rows[0]).toMatchObject({ key: "companies", value: 7, percent: 100 });
    expect(rows.find((r) => r.key === "approved")?.percent).toBe(86);
    expect(rows.find((r) => r.key === "sent")?.percent).toBe(57);
    for (const r of rows) {
      expect(r.percent).toBeGreaterThanOrEqual(0);
      expect(r.percent).toBeLessThanOrEqual(100);
    }
  });

  it("gives a step that has companies a visible bar and a step with none no bar", () => {
    const rows = funnelRows(funnel({ companies: 500, researched: 1, draft_ready: 0 }));
    expect(rows.find((r) => r.key === "researched")?.percent).toBe(3);
    expect(rows.find((r) => r.key === "draft_ready")?.percent).toBe(0);
  });

  it("copes with a campaign that has no company at all", () => {
    const rows = funnelRows(funnel({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 }));
    expect(rows.every((r) => r.percent === 0)).toBe(true);
    expect(rows[0].detail).toBe("No company has been added yet");
    expect(rows[1].detail).toBe("None yet");
    expect(rows[7].detail).toBe("Nothing is due");
  });

  it("puts every number in words as well, so the bar is never the only carrier", () => {
    const rows = funnelRows(funnel());
    expect(rows[0].detail).toBe("Every company in this campaign");
    expect(rows.find((r) => r.key === "researched")?.detail).toBe("100% of the companies");
    expect(rows.find((r) => r.key === "approved")?.detail).toBe("86% of the companies");
    expect(rows.find((r) => r.key === "meetings")?.detail).toBe("14% of the companies");
    expect(rows.find((r) => r.key === "follow_ups_due")?.detail).toBe("1 message to follow up");
    expect(funnelRows(funnel({ follow_ups_due: 3 })).find((r) => r.key === "follow_ups_due")?.detail).toBe("3 messages to follow up");
  });

  it("says so when companies were removed after their message was sent, instead of forcing a funnel shape", () => {
    const after = funnel({ companies: 2, researched: 2, draft_ready: 2, approved: 2, sent: 4, replied: 3, meetings: 1 });
    const rows = funnelRows(after);
    expect(rows.find((r) => r.key === "sent")?.detail).toContain("More than the companies now in it");
    expect(rows.find((r) => r.key === "sent")?.percent).toBe(100);
    expect(funnelNote(after)).toContain("removed after their message was sent");
    expect(funnelNote(funnel())).toBeNull();
    const none = funnelRows(funnel({ companies: 0, sent: 2 }));
    expect(none.find((r) => r.key === "sent")?.detail).toBe("Sent before the companies were removed");
  });

  it("reads the eight numbers as one sentence", () => {
    expect(funnelSummary(funnel())).toBe("Companies 7, Researched 7, Draft ready 7, Approved 6, Sent 4, Replied 2, Meetings 1, Follow-ups due 1");
  });

  it("says how many member companies are shown when the list was cut", () => {
    expect(memberCountWords(7, 7)).toBe("7 companies shown, newest added first");
    expect(memberCountWords(1, 1)).toBe("1 company shown, newest added first");
    expect(memberCountWords(500, 612)).toBe("500 companies shown of 612, newest added first");
  });
});

describe("the answer of Add to campaign in plain words", () => {
  const ref = { id: "00000000-0000-4000-a000-000000000002", name: "Cold storage outreach", status: "ACTIVE" as const };
  const result = (over: Partial<CampaignAddResult> = {}): CampaignAddResult => ({ added: 2, already_in_campaign: 1, skipped: [], campaign: view(), ...over });

  it("names the campaign and counts what was added", () => {
    expect(addResultWords(result({ added: 1, already_in_campaign: 0 }), () => undefined)).toMatchObject({ added: "Added 1 company to Spring logistics push.", already: null, skippedTitle: null, skipped: [] });
    expect(addResultWords(result({ added: 3 }), () => undefined).added).toBe("Added 3 companies to Spring logistics push.");
    expect(addResultWords(result({ added: 0, already_in_campaign: 0 }), () => undefined).added).toBe("No company was added.");
  });

  it("says how many were already in the campaign", () => {
    expect(addResultWords(result({ already_in_campaign: 1 }), () => undefined).already).toBe("1 company was already in this campaign.");
    expect(addResultWords(result({ already_in_campaign: 4 }), () => undefined).already).toBe("4 companies were already in this campaign.");
  });

  it("lists each company that was left out by name, with the server's sentence and the other campaign", () => {
    const names: Record<string, string> = { c1: "Redwood Tools", c2: "Atlas Distribution" };
    const words = addResultWords(
      result({
        skipped: [
          { company_id: "c1", reason: "not_a_lead", campaign: null },
          { company_id: "c2", reason: "in_other_campaign", campaign: ref },
          { company_id: "c3", reason: "not_a_lead", campaign: null },
        ],
      }),
      (id) => names[id],
    );
    expect(words.skippedTitle).toBe("3 companies were left out:");
    expect(words.skipped).toEqual([
      { company_id: "c1", name: "Redwood Tools", sentence: CAMPAIGN_NOT_A_LEAD_MESSAGE, campaign: null },
      { company_id: "c2", name: "Atlas Distribution", sentence: CAMPAIGN_IN_OTHER_MESSAGE, campaign: ref },
      { company_id: "c3", name: "A company", sentence: CAMPAIGN_NOT_A_LEAD_MESSAGE, campaign: null },
    ]);
    expect(skipSentence("in_other_campaign")).toBe(CAMPAIGN_IN_OTHER_MESSAGE);
    expect(skipSentence("not_a_lead")).toBe(CAMPAIGN_NOT_A_LEAD_MESSAGE);
  });

  it("uses the singular for one company left out", () => {
    expect(addResultWords(result({ skipped: [{ company_id: "c1", reason: "not_a_lead", campaign: null }] }), () => undefined).skippedTitle).toBe("1 company was left out:");
  });
});

describe("ticking companies on the Companies list", () => {
  const page = ["a", "b", "c"];

  it("tells none, some and all of the page apart", () => {
    expect(tickState(page, new Set())).toBe("none");
    expect(tickState(page, new Set(["b"]))).toBe("some");
    expect(tickState(page, new Set(["a", "b", "c"]))).toBe("all");
    expect(tickState(page, new Set(["z"]))).toBe("none");
  });

  it("toggles one company without touching the set it was given", () => {
    const start = new Set(["a"]);
    const added = toggleTick(start, "b");
    expect([...added].sort()).toEqual(["a", "b"]);
    expect([...start]).toEqual(["a"]);
    expect([...toggleTick(added, "a")]).toEqual(["b"]);
  });

  it("ticks or clears this page only", () => {
    expect([...tickPage(page, true)]).toEqual(page);
    expect(tickPage(page, false).size).toBe(0);
  });

  it("drops ticks of companies that are no longer on the page", () => {
    expect([...pruneTicks(new Set(["a", "x"]), page)]).toEqual(["a"]);
    expect(pruneTicks(new Set(), page).size).toBe(0);
  });

  it("says how many are selected", () => {
    expect(selectedWords(1)).toBe("1 company selected");
    expect(selectedWords(4)).toBe("4 companies selected");
  });

  it("sends at most the contract's limit in one call", () => {
    const many = new Set(Array.from({ length: CAMPAIGN_ADD_MAX + 25 }, (_, i) => `c${i}`));
    expect(idsToAdd(many)).toHaveLength(CAMPAIGN_ADD_MAX);
    expect(idsToAdd(new Set(["a", "b"]))).toEqual(["a", "b"]);
  });
});

describe("the companies a confirmed Discover shortlist created", () => {
  it("keeps the ones the gates created, once each, and leaves out removed, duplicate, rejected and unlinked candidates", () => {
    const ids = newCompanyIds([
      { removed: false, gate_result: "ACCEPTED", company_id: "c1" },
      { removed: false, gate_result: "ACCEPTED", company_id: "c1" },
      { removed: false, gate_result: "ON_HOLD", company_id: "c2" },
      { removed: false, gate_result: "SUPPRESSED", company_id: "c3" },
      { removed: false, gate_result: "BLOCKED_EXISTING_CLIENT", company_id: "c4" },
      { removed: false, gate_result: "DUPLICATE", company_id: "c5" },
      { removed: false, gate_result: "REJECTED_INVALID", company_id: null },
      { removed: true, gate_result: "ACCEPTED", company_id: "c6" },
      { removed: false, gate_result: null, company_id: "c7" },
      { removed: false, gate_result: "ACCEPTED", company_id: null },
    ]);
    expect(ids).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("is empty before the shortlist is confirmed", () => {
    expect(newCompanyIds([{ removed: false, gate_result: null, company_id: null }])).toEqual([]);
    expect(newCompanyIds([])).toEqual([]);
  });

  it("labels the button so it is plainly separate from the confirm button", () => {
    expect(ADD_NEW_COMPANIES_LABEL).toBe("Add the new companies to a campaign");
  });
});

describe("no new copy uses an em dash", () => {
  it("keeps the words of this file plain", () => {
    const all = [ADD_NEW_COMPANIES_LABEL, ARCHIVE_CONFIRM_TEXT, ...FUNNEL_STEPS.flatMap((s) => [s.label, s.hint]), ...Object.values(CAMPAIGN_STATUS_WORDS).flatMap((w) => [w.label, w.description])];
    for (const text of all) expect(text).not.toMatch(/—|–/);
  });
});
