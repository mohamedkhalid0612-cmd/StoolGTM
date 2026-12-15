/**
 * Pure helpers of the campaign screens (CR-015 phase C; decisions in project-docs/cr015-kickoff.md, contract in lib/contracts/campaign.ts). No React here, so
 * every rule that decides what a screen shows is tested without a browser. Owner: WS-FE.
 *
 * What the server decides, the screen only shows: `can_create` and `can_manage` say who may write, the funnel numbers come from the business tables, a name that
 * is already used and a company that can not join come back as fixed sentences. This file turns those answers into words and into "which box is drawn".
 * A campaign is a grouping and nothing else: nothing here starts research, writes a message or sends one.
 */
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_CHANNEL_LABEL,
  CAMPAIGN_IN_OTHER_MESSAGE,
  CAMPAIGN_NOT_A_LEAD_MESSAGE,
  CAMPAIGN_STATUS_FILTERS,
  CampaignCreateInput,
  type CampaignAddResult,
  type CampaignChannel,
  type CampaignFunnel,
  type CampaignList,
  type CampaignListQuery,
} from "@/lib/contracts/campaign";
import type { Candidate } from "@/lib/contracts/discovery";
import { OutreachQuery, type CampaignRef, type CampaignStatus } from "@/lib/contracts/outreach";

// ---------------------------------------------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------------------------------------------

export const campaignHref = (id: string): string => `/campaigns/${encodeURIComponent(id)}`;

/** The Outreach page limited to the messages marked as sent in one campaign (the detail page links here). */
export const campaignMessagesHref = (id: string): string => `/outreach?campaign_id=${encodeURIComponent(id)}`;

export type CampaignFilter = CampaignListQuery["status"];

/** The address of the Campaigns page for a filter (Active is the page's own default). */
export const campaignsHref = (filter: CampaignFilter): string => (filter === "active" ? "/campaigns" : `/campaigns?status=${filter}`);

/** The filter named in the page address. Anything else is Active. */
export function parseCampaignFilter(raw: string | null | undefined): CampaignFilter {
  return (CAMPAIGN_STATUS_FILTERS as readonly string[]).includes(raw ?? "") ? (raw as CampaignFilter) : "active";
}

/** The campaign named in the Outreach page address (`?campaign_id=`), or null when there is none or it is not an id (then the page shows every message). */
export function parseCampaignIdParam(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return OutreachQuery.shape.campaign_id.safeParse(raw).success ? raw : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

export const channelWordsFor = (channel: CampaignChannel): string => CAMPAIGN_CHANNEL_LABEL[channel];

export const CAMPAIGN_STATUS_WORDS: Record<CampaignStatus, { label: string; description: string }> = {
  ACTIVE: { label: "Active", description: "Open. Companies can be added and removed." },
  ARCHIVED: { label: "Archived", description: "Closed for good. It keeps its companies and its numbers and takes no new company." },
};

export const CAMPAIGN_CHANNEL_OPTIONS: readonly { value: CampaignChannel; label: string }[] = (Object.keys(CAMPAIGN_CHANNEL_LABEL) as CampaignChannel[]).map((value) => ({
  value,
  label: CAMPAIGN_CHANNEL_LABEL[value],
}));

/** What the channel of a campaign is: a label for the person. Mark as sent still takes its own channel. */
export const CAMPAIGN_CHANNEL_NOTE = "The channel is a label for you. When you mark a draft as sent you still choose where you sent it.";

export const CAMPAIGN_VIEWER_TEXT = "You can read the campaigns here. Only a reviewer or admin can create or change one.";

/** Said once on the detail page of an archived campaign, with the contract's own sentence. */
export const ARCHIVE_CONFIRM_TEXT =
  "Archiving is final. The campaign keeps its name, its companies and its numbers, takes no new company, and frees its companies so they can join another campaign. You cannot reopen it: start a new campaign instead.";

export const TRUNCATED_NOTE = "Only the newest companies are listed here. The numbers above count every company in the campaign.";

export const plural = (n: number, one: string, many: string): string => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** The filter pills: Active, Archived, All, each with the count of the whole organization. */
export const CAMPAIGN_FILTER_VIEW: readonly { value: CampaignFilter; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
];

export function filterCount(counts: CampaignList["counts"], filter: CampaignFilter): number {
  return filter === "active" ? counts.active : filter === "archived" ? counts.archived : counts.active + counts.archived;
}

export interface EmptyWords {
  title: string;
  body: string;
}

/** What an empty list says, for each filter. `canCreate` says whether the person can make the first campaign. */
export function campaignEmptyWords(filter: CampaignFilter, counts: CampaignList["counts"], canCreate: boolean): EmptyWords {
  const none = counts.active + counts.archived === 0;
  if (none) {
    return {
      title: "No campaigns yet",
      body: canCreate
        ? "Make a campaign above, then add companies to it from the Companies page or from a confirmed shortlist."
        : "A reviewer or admin can make a campaign. It will show here with its numbers.",
    };
  }
  if (filter === "archived") return { title: "No archived campaigns", body: "A campaign you archive shows here with its companies and its numbers." };
  if (filter === "active") return { title: "No active campaigns", body: canCreate ? "Every campaign is archived. Make a new campaign above to start again." : "Every campaign is archived. A reviewer or admin can make a new one." };
  return { title: "No campaigns yet", body: "Campaigns appear here once someone makes one." };
}

// ---------------------------------------------------------------------------------------------------------------------
// Name
// ---------------------------------------------------------------------------------------------------------------------

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/**
 * A campaign name as typed, checked before it is sent: 1 to 80 characters after trimming, with the contract's own sentences. Whether the name is already used
 * (without regard to case, archived campaigns too) is the server's to say: it answers 409 with a fixed sentence.
 */
export function checkCampaignName(raw: string): NameCheck {
  const parsed = CampaignCreateInput.shape.name.safeParse(raw);
  return parsed.success ? { ok: true, name: parsed.data } : { ok: false, message: parsed.error.issues[0]?.message ?? "Give the campaign a name" };
}

// ---------------------------------------------------------------------------------------------------------------------
// The funnel
// ---------------------------------------------------------------------------------------------------------------------

export interface FunnelStep {
  key: keyof CampaignFunnel;
  label: string;
  /** One plain line: what the number counts. */
  hint: string;
}

/** The eight numbers of a campaign, in the order a company moves through them. Definitions follow lib/contracts/campaign.ts. */
export const FUNNEL_STEPS: readonly FunnelStep[] = [
  { key: "companies", label: "Companies", hint: "Companies in this campaign now" },
  { key: "researched", label: "Researched", hint: "Research has finished for the company" },
  { key: "draft_ready", label: "Draft ready", hint: "A draft is ready to review, or already further along" },
  { key: "approved", label: "Approved", hint: "A reviewer approved a draft, or it was already sent" },
  { key: "sent", label: "Sent", hint: "Marked as sent while the company was in this campaign" },
  { key: "replied", label: "Replied", hint: "Replied, or booked a meeting" },
  { key: "meetings", label: "Meetings", hint: "A meeting is booked" },
  { key: "follow_ups_due", label: "Follow-ups due", hint: "The follow-up date has arrived and there is no outcome yet" },
];

export interface FunnelRow extends FunnelStep {
  value: number;
  /** The bar's length, 0 to 100, on one scale for all eight steps. A step with companies never rounds down to nothing. */
  percent: number;
  /** The same information in words, so the bar is never the only carrier (a screen reader and a person who cannot tell the lengths apart read this). */
  detail: string;
}

/**
 * The eight rows of the funnel, each with its bar and its words. The bars share one scale (the biggest number), so a bar is never longer than the box. Sent,
 * replied and meetings count messages sent in this campaign, so after a removal they can be larger than the companies now in it: the words say so instead
 * of forcing the numbers into a funnel shape.
 */
export function funnelRows(funnel: CampaignFunnel): FunnelRow[] {
  const values = FUNNEL_STEPS.map((s) => funnel[s.key]);
  const top = Math.max(1, ...values);
  return FUNNEL_STEPS.map((step, i) => {
    const value = values[i];
    const percent = value === 0 ? 0 : Math.max(3, Math.round((value / top) * 100));
    return { ...step, value, percent, detail: funnelDetail(step.key, value, funnel.companies) };
  });
}

function funnelDetail(key: keyof CampaignFunnel, value: number, companies: number): string {
  if (key === "companies") return value === 0 ? "No company has been added yet" : "Every company in this campaign";
  if (key === "follow_ups_due") return value === 0 ? "Nothing is due" : `${plural(value, "message", "messages")} to follow up`;
  if (value === 0) return "None yet";
  if (companies === 0) return "Sent before the companies were removed";
  if (value > companies) return "More than the companies now in it: some were removed after sending";
  return `${Math.round((value / companies) * 100)}% of the companies`;
}

/** A line under the funnel when a later step is larger than the companies now in the campaign (companies were removed after their message was sent). */
export function funnelNote(funnel: CampaignFunnel): string | null {
  const over = funnel.sent > funnel.companies || funnel.replied > funnel.companies || funnel.meetings > funnel.companies;
  return over ? "Some companies were removed after their message was sent. What was already sent keeps counting here." : null;
}

/** The figures of a campaign as one sentence (a screen reader reads a card with this as its summary). */
export function funnelSummary(funnel: CampaignFunnel): string {
  return FUNNEL_STEPS.map((s) => `${s.label} ${funnel[s.key]}`).join(", ");
}

// ---------------------------------------------------------------------------------------------------------------------
// The member companies
// ---------------------------------------------------------------------------------------------------------------------

/** The sentence under the member table when it was cut at the contract's limit. */
export const memberCountWords = (shown: number, total: number): string => `${plural(shown, "company", "companies")} shown${shown < total ? ` of ${total.toLocaleString("en-GB")}` : ""}, newest added first`;

// ---------------------------------------------------------------------------------------------------------------------
// Adding companies: the answer in plain words
// ---------------------------------------------------------------------------------------------------------------------

export interface SkippedLine {
  company_id: string;
  /** The company's name when the screen knows it, else "A company". */
  name: string;
  /** The server's fixed sentence for the reason. */
  sentence: string;
  /** The other active campaign, for a company that is already in one. */
  campaign: CampaignRef | null;
}

export interface AddResultWords {
  /** "Added 3 companies to Spring logistics push." or "No company was added." */
  added: string;
  /** "2 were already in this campaign." or null. */
  already: string | null;
  /** "2 companies were left out:" or null. */
  skippedTitle: string | null;
  skipped: SkippedLine[];
}

/** The fixed sentence for a reason a company was left out. */
export const skipSentence = (reason: CampaignAddResult["skipped"][number]["reason"]): string => (reason === "in_other_campaign" ? CAMPAIGN_IN_OTHER_MESSAGE : CAMPAIGN_NOT_A_LEAD_MESSAGE);

/** The result of "Add to campaign" in plain words: what was added, what was already in, what was left out and why, each company by name. */
export function addResultWords(result: CampaignAddResult, nameOf: (companyId: string) => string | undefined): AddResultWords {
  const n = result.skipped.length;
  return {
    added: result.added === 0 ? "No company was added." : `Added ${plural(result.added, "company", "companies")} to ${result.campaign.name}.`,
    already: result.already_in_campaign === 0 ? null : `${plural(result.already_in_campaign, "company was", "companies were")} already in this campaign.`,
    skippedTitle: n === 0 ? null : `${plural(n, "company was", "companies were")} left out:`,
    skipped: result.skipped.map((s) => ({ company_id: s.company_id, name: nameOf(s.company_id) ?? "A company", sentence: skipSentence(s.reason), campaign: s.campaign })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ticking companies on the Companies list (this page only)
// ---------------------------------------------------------------------------------------------------------------------

export type TickState = "none" | "some" | "all";

/** Whether none, some or all of the companies on the page are ticked (the header box is empty, half or full). */
export function tickState(pageIds: readonly string[], selected: ReadonlySet<string>): TickState {
  const ticked = pageIds.filter((id) => selected.has(id)).length;
  return ticked === 0 ? "none" : ticked === pageIds.length ? "all" : "some";
}

export function toggleTick(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Ticks every company on this page, or clears them. The selection never reaches past the page: ids of other pages are dropped. */
export function tickPage(pageIds: readonly string[], on: boolean): Set<string> {
  return on ? new Set(pageIds) : new Set();
}

/** Keeps only the ticked companies that are still on the page (a new page, a new search or a status filter starts a new selection). */
export function pruneTicks(selected: ReadonlySet<string>, pageIds: readonly string[]): Set<string> {
  const onPage = new Set(pageIds);
  return new Set([...selected].filter((id) => onPage.has(id)));
}

/** "3 companies selected". */
export const selectedWords = (n: number): string => `${plural(n, "company", "companies")} selected`;

/** The ids sent to the server: at most the contract's limit in one call. */
export const idsToAdd = (selected: ReadonlySet<string>): string[] => [...selected].slice(0, CAMPAIGN_ADD_MAX);

// ---------------------------------------------------------------------------------------------------------------------
// Discover: the companies a confirmed shortlist created
// ---------------------------------------------------------------------------------------------------------------------

/** The gate results that created a company record. A duplicate points at a company that was already there and a rejected row created nothing. */
const CREATED_RESULTS: readonly string[] = ["ACCEPTED", "ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT"];

/**
 * The ids of the companies a confirmed run created: candidates that were not removed and have a company with one of the created results, each once. The
 * server decides which of them can join a campaign (a suppressed or client company is reported as left out, with the reason).
 */
export function newCompanyIds(candidates: readonly Pick<Candidate, "removed" | "gate_result" | "company_id">[]): string[] {
  const ids: string[] = [];
  for (const c of candidates) {
    if (c.removed || !c.company_id || !c.gate_result || !CREATED_RESULTS.includes(c.gate_result)) continue;
    if (!ids.includes(c.company_id)) ids.push(c.company_id);
  }
  return ids;
}

export const ADD_NEW_COMPANIES_LABEL = "Add the new companies to a campaign";
