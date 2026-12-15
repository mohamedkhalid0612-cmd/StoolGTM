import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_AUDIT_ACTIONS,
  CAMPAIGN_NAME_MAX,
  CampaignAddResult,
  CampaignCompaniesInput,
  CampaignCreateInput,
  CampaignDetail,
  CampaignList,
  CampaignListQuery,
  CampaignUpdateInput,
  CampaignView,
  CompanyOutreach,
  OutreachMessageView,
  OutreachQuery,
} from "./index";

const ID = "0f0f0f0f-0000-4000-8000-000000000001";
const at = "2026-12-15T10:00:00.000Z";
const funnel = { companies: 12, researched: 10, draft_ready: 8, approved: 6, sent: 5, replied: 2, meetings: 1, follow_ups_due: 1 };
const view = { id: ID, name: "UK cold chain Q1", channel: "both", status: "ACTIVE", created_at: at, archived_at: null, funnel, can_manage: true };

describe("campaign inputs (decision 8)", () => {
  it("a name is trimmed, 1 to 80 characters", () => {
    expect(CampaignCreateInput.parse({ name: "  UK cold chain  ", channel: "email" }).name).toBe("UK cold chain");
    expect(CampaignCreateInput.safeParse({ name: "   ", channel: "email" }).success).toBe(false);
    expect(CampaignCreateInput.safeParse({ name: "x".repeat(CAMPAIGN_NAME_MAX), channel: "email" }).success).toBe(true);
    expect(CampaignCreateInput.safeParse({ name: "x".repeat(CAMPAIGN_NAME_MAX + 1), channel: "email" }).success).toBe(false);
  });
  it("the channel is email, linkedin or both, and nothing else is accepted in the body", () => {
    expect(CampaignCreateInput.safeParse({ name: "a", channel: "sms" }).success).toBe(false);
    expect(CampaignCreateInput.safeParse({ name: "a", channel: "both", org_id: ID }).success).toBe(false);
    expect(CampaignCreateInput.safeParse({ name: "a", channel: "both", status: "ARCHIVED" }).success).toBe(false);
  });
  it("an update changes at least one thing and can only archive, never reopen", () => {
    expect(CampaignUpdateInput.safeParse({}).success).toBe(false);
    expect(CampaignUpdateInput.safeParse({ status: "ARCHIVED" }).success).toBe(true);
    expect(CampaignUpdateInput.safeParse({ status: "ACTIVE" }).success).toBe(false);
    expect(CampaignUpdateInput.safeParse({ name: "New name", channel: "linkedin" }).success).toBe(true);
    expect(CampaignUpdateInput.safeParse({ name: "" }).success).toBe(false);
  });
  it("add takes 1 to 200 company ids, each a uuid, each once", () => {
    expect(CampaignCompaniesInput.safeParse({ company_ids: [ID] }).success).toBe(true);
    expect(CampaignCompaniesInput.safeParse({ company_ids: [] }).success).toBe(false);
    expect(CampaignCompaniesInput.safeParse({ company_ids: ["c_1"] }).success).toBe(false);
    expect(CampaignCompaniesInput.safeParse({ company_ids: [ID, ID] }).success).toBe(false);
    const many = Array.from({ length: CAMPAIGN_ADD_MAX + 1 }, (_, i) => `0f0f0f0f-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(CampaignCompaniesInput.safeParse({ company_ids: many }).success).toBe(false);
    expect(CampaignCompaniesInput.safeParse({ company_ids: many.slice(0, CAMPAIGN_ADD_MAX) }).success).toBe(true);
    expect(CampaignCompaniesInput.safeParse({ company_ids: [ID], campaign_id: ID }).success).toBe(false);
  });
  it("the list shows active campaigns unless asked", () => {
    expect(CampaignListQuery.parse({}).status).toBe("active");
    expect(CampaignListQuery.safeParse({ status: "everything" }).success).toBe(false);
  });
});

describe("campaign views", () => {
  it("a campaign carries its funnel and no user id", () => {
    expect(CampaignView.safeParse(view).success).toBe(true);
    expect(CampaignView.safeParse({ ...view, funnel: { ...funnel, sent: -1 } }).success).toBe(false);
    expect(CampaignView.safeParse({ ...view, status: "PAUSED" }).success).toBe(false);
    expect(Object.keys(CampaignView.shape)).not.toContain("created_by");
  });
  it("the list, the detail and the add answer parse", () => {
    expect(CampaignList.safeParse({ campaigns: [view], counts: { active: 1, archived: 0 }, can_create: true }).success).toBe(true);
    const row = { company_id: ID, name: "Harbour Cold Chain", domain: "harbour.example", country: "GB", status: "RESEARCHED", draft_state: "EXPORTED", outcome: null, sent: true, added_at: at };
    expect(CampaignDetail.safeParse({ campaign: view, companies: [row], truncated: false }).success).toBe(true);
    expect(CampaignDetail.safeParse({ campaign: view, companies: [{ ...row, draft_state: "SOLD" }], truncated: false }).success).toBe(false);
    const result = {
      added: 2,
      already_in_campaign: 1,
      skipped: [{ company_id: ID, reason: "in_other_campaign", campaign: { id: ID, name: "Other", status: "ACTIVE" } }, { company_id: ID, reason: "not_a_lead", campaign: null }],
      campaign: view,
    };
    expect(CampaignAddResult.safeParse(result).success).toBe(true);
    expect(CampaignAddResult.safeParse({ ...result, skipped: [{ company_id: ID, reason: "because", campaign: null }] }).success).toBe(false);
  });
  it("a sent message and a company page can name their campaign, and still parse without one", () => {
    const message = {
      id: ID, draft_id: ID, company_id: ID, company_name: "Harbour Cold Chain", domain: "harbour.example", country: "GB", channel: "email", sent_on: "2026-12-09",
      sent_by_you: true, outcome: null, outcome_at: null, follow_up_on: null, follow_up_due: false, company_note: null, can_update: true, created_at: at,
    };
    expect(OutreachMessageView.safeParse(message).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message, campaign: { id: ID, name: "UK cold chain Q1", status: "ACTIVE" } }).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message, campaign: null }).success).toBe(true);
    expect(CompanyOutreach.safeParse({ company_id: ID, messages: [message] }).success).toBe(true);
    expect(CompanyOutreach.safeParse({ company_id: ID, messages: [message], campaign: { id: ID, name: "UK cold chain Q1", status: "ACTIVE" } }).success).toBe(true);
  });
  it("the outreach list can be limited to one campaign", () => {
    expect(OutreachQuery.parse({}).campaign_id).toBeUndefined();
    expect(OutreachQuery.safeParse({ campaign_id: ID }).success).toBe(true);
    expect(OutreachQuery.safeParse({ campaign_id: "all" }).success).toBe(false);
  });
  it("the audit actions are the four of decision 16 that belong to campaigns", () => {
    expect([...CAMPAIGN_AUDIT_ACTIONS]).toEqual(["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"]);
  });
});
