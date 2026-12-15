/** CR-015 phase C: the pure campaign rules (lib/domain/campaign.ts): the name, who and which companies, the funnel, the views. No database, no clock. */
import { describe, expect, it } from "vitest";
import { CAMPAIGN_NAME_MAX, CampaignCreateInput, CampaignView, CompanyStatus, type CompanyStatus as CompanyStatusValue, type DraftState, type OutreachOutcome, type Role } from "@/lib/contracts";
import {
  APPROVED_OR_LATER,
  CAMPAIGN_NAME_EMPTY_MESSAGE,
  CAMPAIGN_NAME_LONG_MESSAGE,
  CAMPAIGN_NAME_PLAIN_MESSAGE,
  DRAFT_READY_OR_LATER,
  bestOutcome,
  campaignCountsOf,
  campaignNameKey,
  canManageCampaigns,
  checkCampaignName,
  compareCampaignNewestFirst,
  compareMemberNewestFirst,
  emptyFunnel,
  funnelOf,
  isCampaignLead,
  matchesStatusFilter,
  sameCampaignName,
  skipReasonOf,
  toCampaignCompanyRows,
  toCampaignRef,
  toCampaignView,
  type CampaignRow,
} from "./campaign";
import { isFollowUpDue } from "./outreach";

const TODAY = "2026-12-15";
const at = "2026-12-15T10:00:00.000Z";
const row = (over: Partial<CampaignRow> = {}): CampaignRow => ({ id: "0f0f0f0f-0000-4000-8000-000000000001", name: "UK cold chain", channel: "both", status: "ACTIVE", created_by: "u-1", created_at: at, archived_at: null, ...over });

describe("the name (decision 8)", () => {
  it("is trimmed and kept as it was written otherwise", () => {
    expect(checkCampaignName("  UK cold chain  ")).toEqual({ ok: true, name: "UK cold chain" });
    expect(checkCampaignName("Q1 / DACH (email) & friends")).toEqual({ ok: true, name: "Q1 / DACH (email) & friends" });
    expect(checkCampaignName("<b>not markup</b>")).toEqual({ ok: true, name: "<b>not markup</b>" }); // plain text: it is shown as text, never as markup
  });
  it("is 1 to 80 characters", () => {
    expect(checkCampaignName("")).toEqual({ ok: false, message: CAMPAIGN_NAME_EMPTY_MESSAGE });
    expect(checkCampaignName("   ")).toEqual({ ok: false, message: CAMPAIGN_NAME_EMPTY_MESSAGE });
    expect(checkCampaignName("x".repeat(CAMPAIGN_NAME_MAX)).ok).toBe(true);
    expect(checkCampaignName("x".repeat(CAMPAIGN_NAME_MAX + 1))).toEqual({ ok: false, message: CAMPAIGN_NAME_LONG_MESSAGE });
    expect(checkCampaignName(` ${"x".repeat(CAMPAIGN_NAME_MAX)} `).ok).toBe(true); // the limit counts the trimmed name
  });
  it("is plain text: a line break, a tab, another control character, a line separator are refused", () => {
    for (const bad of ["two\nlines", "two\r\nlines", "tab\there", "bell\u0007", "nul\u0000", "del\u007f", "c1\u0085x", "sep\u2028x", "para\u2029x"]) {
      expect(checkCampaignName(bad), JSON.stringify(bad)).toEqual({ ok: false, message: CAMPAIGN_NAME_PLAIN_MESSAGE });
    }
    expect(checkCampaignName("Zoë Café 東京 🚀").ok).toBe(true);
  });
  it("says the same sentences as the contract's schema for an empty and a long name", () => {
    expect(CampaignCreateInput.safeParse({ name: "  ", channel: "email" }).error?.issues[0].message).toBe(CAMPAIGN_NAME_EMPTY_MESSAGE);
    expect(CampaignCreateInput.safeParse({ name: "x".repeat(CAMPAIGN_NAME_MAX + 1), channel: "email" }).error?.issues[0].message).toBe(CAMPAIGN_NAME_LONG_MESSAGE);
  });
  it("is compared without regard to case or the spaces around it", () => {
    expect(campaignNameKey("  UK Cold Chain ")).toBe("uk cold chain");
    expect(sameCampaignName("UK Cold Chain", "uk cold chain")).toBe(true);
    expect(sameCampaignName(" UK ", "uk")).toBe(true);
    expect(sameCampaignName("UK", "UK 2")).toBe(false);
  });
});

describe("who may manage, and which companies may join", () => {
  it("Reviewer and Admin manage; a Researcher does not", () => {
    expect(canManageCampaigns(["reviewer"])).toBe(true);
    expect(canManageCampaigns(["admin"])).toBe(true);
    expect(canManageCampaigns(["researcher"])).toBe(false);
    expect(canManageCampaigns(["researcher", "reviewer"])).toBe(true);
    expect(canManageCampaigns([])).toBe(false);
  });
  it("a company that is suppressed, an existing client or a duplicate is not a lead; every other status is, ON_HOLD included", () => {
    const notLeads: CompanyStatusValue[] = ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];
    for (const status of CompanyStatus.options) expect(isCampaignLead(status), status).toBe(!notLeads.includes(status));
    expect(isCampaignLead("ON_HOLD")).toBe(true);
  });
  it("the skip reason: not_a_lead first, then in_other_campaign, otherwise none", () => {
    expect(skipReasonOf("SUPPRESSED", false)).toBe("not_a_lead");
    expect(skipReasonOf("BLOCKED_EXISTING_CLIENT", true)).toBe("not_a_lead"); // both apply: the company is not a lead
    expect(skipReasonOf("DUPLICATE", false)).toBe("not_a_lead");
    expect(skipReasonOf("RESEARCHED", true)).toBe("in_other_campaign");
    expect(skipReasonOf("ON_HOLD", true)).toBe("in_other_campaign");
    expect(skipReasonOf("RESEARCHED", false)).toBeNull();
    expect(skipReasonOf("IMPORTED", false)).toBeNull();
    expect(skipReasonOf("ON_HOLD", false)).toBeNull();
  });
});

describe("lists", () => {
  it("the status filter: active, archived or all", () => {
    expect(matchesStatusFilter("ACTIVE", "active")).toBe(true);
    expect(matchesStatusFilter("ARCHIVED", "active")).toBe(false);
    expect(matchesStatusFilter("ARCHIVED", "archived")).toBe(true);
    expect(matchesStatusFilter("ACTIVE", "archived")).toBe(false);
    expect(matchesStatusFilter("ACTIVE", "all")).toBe(true);
    expect(matchesStatusFilter("ARCHIVED", "all")).toBe(true);
  });
  it("newest campaign first, the id breaks a tie; newest member first, the company breaks a tie", () => {
    const a = { id: "a", created_at: "2026-12-15T10:00:00.000Z" };
    const b = { id: "b", created_at: "2026-12-15T11:00:00.000Z" };
    const c = { id: "c", created_at: "2026-12-15T11:00:00.000Z" };
    expect([a, b, c].sort(compareCampaignNewestFirst).map((x) => x.id)).toEqual(["c", "b", "a"]);
    const m = [{ company_id: "x", added_at: "2026-12-15T10:00:00.000Z" }, { company_id: "y", added_at: "2026-12-15T12:00:00.000Z" }, { company_id: "z", added_at: "2026-12-15T12:00:00.000Z" }];
    expect([...m].sort(compareMemberNewestFirst).map((x) => x.company_id)).toEqual(["z", "y", "x"]);
  });
  it("counts both statuses", () => {
    expect(campaignCountsOf([{ status: "ACTIVE" }, { status: "ARCHIVED" }, { status: "ACTIVE" }])).toEqual({ active: 2, archived: 1 });
    expect(campaignCountsOf([])).toEqual({ active: 0, archived: 0 });
  });
});

describe("the funnel (decision 9)", () => {
  const member = (company_id: string) => ({ company_id });
  const draft = (company_id: string, state: DraftState) => ({ company_id, state });
  const msg = (company_id: string, outcome: OutreachOutcome | null = null, follow_up_on: string | null = null) => ({ company_id, outcome, follow_up_on });
  const status = (entries: Record<string, CompanyStatusValue>) => new Map(Object.entries(entries));

  it("an empty campaign is all zeros", () => {
    expect(funnelOf({ members: [], statusOf: new Map(), drafts: [], messages: [], today: TODAY })).toEqual(emptyFunnel());
    expect(emptyFunnel()).toEqual({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
  });

  it("researched: company status RESEARCHED, a draft in ANY state, or a sent message", () => {
    const f = funnelOf({
      members: ["a", "b", "c", "d", "e"].map(member),
      statusOf: status({ a: "RESEARCHED", b: "IMPORTED", c: "IMPORTED", d: "IMPORTED", e: "IMPORTED" }),
      drafts: [draft("b", "GENERATING"), draft("c", "REJECTED")],
      messages: [msg("d")],
      today: TODAY,
    });
    expect(f.companies).toBe(5);
    expect(f.researched).toBe(4); // a (status), b and c (a draft in any state), d (sent); e is only imported
  });

  it("draft ready: DRAFT_READY, EDITED, APPROVED or EXPORTED, or a sent message; REJECTED, REVOKED, VOIDED, NEEDS_RESOLUTION and in-flight states do not count", () => {
    const states: DraftState[] = ["GENERATING", "VALIDATING", "REGENERATING", "DRAFT_READY", "EDITED", "APPROVED", "REJECTED", "REVOKED", "VOIDED", "EXPORTED", "NEEDS_RESOLUTION"];
    for (const state of states) {
      const f = funnelOf({ members: [member("a")], statusOf: status({ a: "IMPORTED" }), drafts: [draft("a", state)], messages: [], today: TODAY });
      expect(f.draft_ready, state).toBe(DRAFT_READY_OR_LATER.includes(state) ? 1 : 0);
      expect(f.approved, state).toBe(APPROVED_OR_LATER.includes(state) ? 1 : 0);
      expect(f.researched, state).toBe(1); // a draft in any state
    }
    expect(DRAFT_READY_OR_LATER).toEqual(["DRAFT_READY", "EDITED", "APPROVED", "EXPORTED"]);
    expect(APPROVED_OR_LATER).toEqual(["APPROVED", "EXPORTED"]);
    const sentOnly = funnelOf({ members: [member("a")], statusOf: status({ a: "IMPORTED" }), drafts: [], messages: [msg("a")], today: TODAY });
    expect(sentOnly).toMatchObject({ researched: 1, draft_ready: 1, approved: 1, sent: 1 });
  });

  it("a company counts once at each step, however many drafts or messages it has", () => {
    const f = funnelOf({
      members: [member("a")],
      statusOf: status({ a: "RESEARCHED" }),
      drafts: [draft("a", "EDITED"), draft("a", "DRAFT_READY"), draft("a", "EXPORTED")],
      messages: [msg("a", "REPLIED"), msg("a", "MEETING")],
      today: TODAY,
    });
    expect(f).toEqual({ companies: 1, researched: 1, draft_ready: 1, approved: 1, sent: 1, replied: 1, meetings: 1, follow_ups_due: 0 });
  });

  it("sent, replied (a meeting is a reply), meetings and follow-ups due count the campaign's messages, members or not", () => {
    const f = funnelOf({
      members: [member("a")], // b and c were removed after they were sent
      statusOf: status({ a: "RESEARCHED" }),
      drafts: [],
      messages: [msg("a", "REPLIED"), msg("b", "MEETING"), msg("c", "NO_REPLY"), msg("d", "BOUNCED"), msg("e", null, "2026-12-10")],
      today: TODAY,
    });
    expect(f).toMatchObject({ companies: 1, sent: 5, replied: 2, meetings: 1, follow_ups_due: 1 });
    // "sent can be larger than the later steps": the numbers are honest, not forced into a funnel shape
    expect(f.sent).toBeGreaterThan(f.approved);
  });

  it("follow-ups due counts messages with the same test as the Due filter (isFollowUpDue): the date has arrived and there is no outcome", () => {
    const messages = [msg("a", null, TODAY), msg("b", null, "2026-12-01"), msg("c", null, "2026-12-16"), msg("d", "NO_REPLY", "2026-12-01"), msg("e", null, null), msg("a", null, "2026-12-02")];
    const f = funnelOf({ members: [], statusOf: new Map(), drafts: [], messages, today: TODAY });
    expect(f.follow_ups_due).toBe(messages.filter((m) => isFollowUpDue(m, TODAY)).length);
    expect(f.follow_ups_due).toBe(3); // a (today), b (earlier), a's second message; a message counts, not a company
    expect(f.sent).toBe(5);
  });

  it("drafts of a company that is not a member count for nobody; a member whose company could not be read is a member and nothing else", () => {
    const f = funnelOf({ members: [member("a"), member("ghost")], statusOf: status({ a: "RESEARCHED" }), drafts: [draft("outsider", "APPROVED")], messages: [], today: TODAY });
    expect(f).toMatchObject({ companies: 2, researched: 1, draft_ready: 0, approved: 0 });
  });

  it("a member listed twice is one company", () => {
    expect(funnelOf({ members: [member("a"), member("a")], statusOf: new Map(), drafts: [], messages: [], today: TODAY }).companies).toBe(1);
  });
});

describe("views", () => {
  const funnel = { companies: 3, researched: 2, draft_ready: 1, approved: 1, sent: 1, replied: 0, meetings: 0, follow_ups_due: 0 };
  it("a campaign view parses against the contract and carries no user id", () => {
    const v = toCampaignView(row(), funnel, { roles: ["reviewer"] });
    expect(CampaignView.parse(v)).toEqual(v);
    expect(JSON.stringify(v)).not.toContain("u-1");
    expect(v).toMatchObject({ name: "UK cold chain", channel: "both", status: "ACTIVE", created_at: at, archived_at: null, funnel, can_manage: true });
  });
  it("can_manage: Reviewer or Admin, and the campaign is not archived", () => {
    const roles: [Role[], boolean][] = [[["reviewer"], true], [["admin"], true], [["researcher"], false], [[], false]];
    for (const [r, expected] of roles) expect(toCampaignView(row(), funnel, { roles: r }).can_manage, r.join()).toBe(expected);
    const archived = toCampaignView(row({ status: "ARCHIVED", archived_at: "2026-12-16T09:00:00Z" }), funnel, { roles: ["admin"] });
    expect(archived).toMatchObject({ status: "ARCHIVED", archived_at: "2026-12-16T09:00:00.000Z", can_manage: false });
  });
  it("a reference is the id, the name and the status only", () => {
    expect(toCampaignRef(row())).toEqual({ id: "0f0f0f0f-0000-4000-8000-000000000001", name: "UK cold chain", status: "ACTIVE" });
    expect(Object.keys(toCampaignRef({ ...row(), created_by: "u-1" } as CampaignRow).valueOf())).toEqual(["id", "name", "status"]);
  });
  it("the best outcome of several messages: a meeting, then a reply, then no reply, then a bounce; none when there is none", () => {
    expect(bestOutcome([])).toBeNull();
    expect(bestOutcome([null, null])).toBeNull();
    expect(bestOutcome(["BOUNCED", "NO_REPLY"])).toBe("NO_REPLY");
    expect(bestOutcome(["NO_REPLY", "REPLIED", null])).toBe("REPLIED");
    expect(bestOutcome(["REPLIED", "MEETING", "BOUNCED"])).toBe("MEETING");
  });
  it("the member rows: newest added first, the newest draft's state, the outcome and the sent mark of THIS campaign's messages; an unreadable company is left out", () => {
    const company = (name: string, st: CompanyStatusValue = "RESEARCHED") => ({ name, domain: `${name.toLowerCase()}.example`, country: "GB", status: st });
    const rows = toCampaignCompanyRows({
      members: [
        { campaign_id: "c", company_id: "a", added_at: "2026-12-15T10:00:00Z" },
        { campaign_id: "c", company_id: "b", added_at: "2026-12-15T11:00:00Z" },
        { campaign_id: "c", company_id: "ghost", added_at: "2026-12-15T12:00:00Z" },
        { campaign_id: "c", company_id: "d", added_at: "2026-12-15T09:00:00Z" },
      ],
      companies: new Map([["a", company("Alpha")], ["b", company("Beta", "ON_HOLD")], ["d", company("Delta", "SUPPRESSED")]]),
      drafts: [{ company_id: "a", state: "EDITED", version: 1 }, { company_id: "a", state: "DRAFT_READY", version: 2 }, { company_id: "d", state: "REJECTED", version: 1 }],
      messages: [{ company_id: "a", outcome: "NO_REPLY" }, { company_id: "a", outcome: "REPLIED" }],
    });
    expect(rows.map((r) => r.company_id)).toEqual(["b", "a", "d"]);
    expect(rows[1]).toEqual({ company_id: "a", name: "Alpha", domain: "alpha.example", country: "GB", status: "RESEARCHED", draft_state: "DRAFT_READY", outcome: "REPLIED", sent: true, added_at: "2026-12-15T10:00:00.000Z" });
    expect(rows[0]).toMatchObject({ status: "ON_HOLD", draft_state: null, outcome: null, sent: false });
    expect(rows[2]).toMatchObject({ status: "SUPPRESSED", draft_state: "REJECTED", sent: false });
  });
});
