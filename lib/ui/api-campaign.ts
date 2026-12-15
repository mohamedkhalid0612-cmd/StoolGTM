/**
 * Typed API client for the CR-015 phase C campaign routes (route table, rules and the fixed sentences: lib/contracts/campaign.ts; decisions in
 * project-docs/cr015-kickoff.md). Owner: WS-FE. Every answer is validated with the contract schemas through the shared `request`; anything else becomes an
 * ApiClientError that carries the server's own sentence, which the screens show as it is.
 *
 *   GET    /api/campaigns?status=                       CampaignList     (every role; own organization only)
 *   POST   /api/campaigns                               CampaignView     (Reviewer or Admin; a name already in use is a 409)
 *   GET    /api/campaigns/[id]                          CampaignDetail   (every role)
 *   PATCH  /api/campaigns/[id]                          CampaignView     (Reviewer or Admin: rename, change the channel, archive)
 *   POST   /api/campaigns/[id]/companies                CampaignAddResult (Reviewer or Admin: up to 200 company ids)
 *   DELETE /api/campaigns/[id]/companies/[companyId]    CampaignView     (Reviewer or Admin)
 *
 * A campaign is a grouping. This client has no function that starts research, writes a message or sends anything.
 */
import {
  CampaignAddResult,
  CampaignDetail,
  CampaignList,
  CampaignView,
  type CampaignCreateInput,
  type CampaignListQuery,
  type CampaignUpdateInput,
} from "@/lib/contracts/campaign";
import { request } from "./api";

const enc = encodeURIComponent;

export const campaignApi = {
  /** Newest first. The counts are for the whole organization, whatever the filter. */
  list: (status: CampaignListQuery["status"] = "active") => request("GET", `/api/campaigns?status=${enc(status)}`, CampaignList),
  /** Makes an ACTIVE campaign. A name already in use (any case, archived ones too) is a 409 with a plain sentence. */
  create: (input: CampaignCreateInput) => request("POST", "/api/campaigns", CampaignView, input),
  /** The campaign, its funnel and its member companies (newest added first). An unknown id is a 404. */
  get: (id: string) => request("GET", `/api/campaigns/${enc(id)}`, CampaignDetail),
  /** Rename, change the channel or archive (`status: "ARCHIVED"`, final). */
  update: (id: string, input: CampaignUpdateInput) => request("PATCH", `/api/campaigns/${enc(id)}`, CampaignView, input),
  /** Adds companies: the ones added, the ones already in it and the ones left out with the reason. Never starts research and never writes a message. */
  addCompanies: (id: string, companyIds: readonly string[]) => request("POST", `/api/campaigns/${enc(id)}/companies`, CampaignAddResult, { company_ids: [...companyIds] }),
  /** Takes one company out of an ACTIVE campaign. What was already sent keeps naming the campaign. */
  removeCompany: (id: string, companyId: string) => request("DELETE", `/api/campaigns/${enc(id)}/companies/${enc(companyId)}`, CampaignView),
};
