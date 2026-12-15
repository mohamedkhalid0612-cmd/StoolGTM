/**
 * Typed API client for the CR-015 outreach routes (route table and pinned answers: lib/contracts/outreach.ts, decisions in project-docs/cr015-kickoff.md).
 * Owner: WS-FE. Every answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError.
 *
 *   POST /api/drafts/[id]/sent          MarkSentInput    -> OutreachMessageView (the draft must be EXPORTED; Reviewer or Admin; a second mark is 409)
 *   PUT  /api/outreach/[id]/outcome     SetOutcomeInput  -> OutreachMessageView (null clears it; Reviewer or Admin)
 *   PUT  /api/outreach/[id]/follow-up   SetFollowUpInput -> OutreachMessageView (phase B screens; the route ships with phase A)
 *   GET  /api/outreach?filter=&campaign_id=  OutreachList  (every role; own organization only; campaign_id: phase C)
 *   GET  /api/companies/[id]/outreach   CompanyOutreach  (every role; own organization only)
 *
 * "Sent" is what a person did in their own mailbox or on LinkedIn. This client has no function that sends anything, and none that talks to LinkedIn.
 */
import {
  CompanyOutreach,
  OutreachList,
  OutreachMessageView,
  type MarkSentInput,
  type OutreachFilter,
  type OutreachOutcome,
} from "@/lib/contracts/outreach";
import { request } from "./api";

const enc = encodeURIComponent;

export const outreachApi = {
  /** Records that a person sent an exported draft. `sent_on` defaults to today on the server; a second mark of the same draft is a 409 with a plain reason. */
  markSent: (draftId: string, input: MarkSentInput) => request("POST", `/api/drafts/${enc(draftId)}/sent`, OutreachMessageView, input),
  /** `null` goes back to "None yet". Each change is audited on the server with the previous value. */
  setOutcome: (id: string, outcome: OutreachOutcome | null) => request("PUT", `/api/outreach/${enc(id)}/outcome`, OutreachMessageView, { outcome }),
  /** `null` clears the date. Refused (409) while the outcome is Replied, Meeting booked or Bounced. */
  setFollowUp: (id: string, date: string | null) => request("PUT", `/api/outreach/${enc(id)}/follow-up`, OutreachMessageView, { follow_up_on: date }),
  /**
   * Newest sent date first. The counts are for the whole organization, whatever the filter. `campaignId` (phase C) keeps only the messages that were marked as
   * sent while the company was in that campaign; an unknown campaign is a 404.
   */
  listOutreach: (filter: OutreachFilter = "all", campaignId?: string) =>
    request("GET", `/api/outreach?filter=${enc(filter)}${campaignId ? `&campaign_id=${enc(campaignId)}` : ""}`, OutreachList),
  /** The company's sent messages, newest first. */
  companyOutreach: (companyId: string) => request("GET", `/api/companies/${enc(companyId)}/outreach`, CompanyOutreach),
};
