/**
 * CR-015 phase C: the small reads that other services share with the campaign service (a sent message names its campaign, a company page names its active campaign, Mark as
 * sent copies the company's active campaign). They live here, not in campaign-service.ts, so the outreach and draft services can use them without an import cycle.
 *
 * Reads that decorate a page (`readCampaignRefs`, `readActiveCampaignRef`) never throw: an unreadable campaign leaves the `campaign` field out, it never breaks the page it
 * sits on (the same rule as the outreach numbers on Home). Mark as sent is different: `activeCampaignRefOf` throws, because a message written without its campaign would
 * keep no campaign for good (the database refuses to change `campaign_id` later) and the numbers of the campaign would be wrong without anybody seeing it.
 */
import type { CampaignRef } from "@/lib/contracts";
import { toCampaignRef, type CampaignRow } from "@/lib/domain/campaign";
import type { SessionContext } from "./auth";
import { ApiError, notFound } from "./errors";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const kindOf = (e: unknown): string => (e instanceof ApiError ? `${e.name}:${e.code}` : e instanceof Error ? e.name : "unknown");

/**
 * The campaign of the caller's organization, or 404. Another organization's campaign is audited as CROSS_ORG_ACCESS_DENIED (ids only) and looks like a missing one (NFR-SEC-2):
 * the same body, and nothing is written but the audit row.
 */
export async function findCampaign(ctx: SessionContext, store: Store, id: string): Promise<CampaignRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getCampaign(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("campaign", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "campaign", targetId: id });
  }
  throw notFound();
}

/**
 * Per id, the campaign as a reference (name and status), for the sent messages of a page. `undefined` when the campaigns could not be read (the page then leaves `campaign` out).
 * Ids that are not (or no longer) campaigns of the organization are simply absent from the map. Never throws and logs the error KIND only.
 */
export async function readCampaignRefs(store: Store, orgId: string, ids: readonly (string | null)[]): Promise<Map<string, CampaignRef> | undefined> {
  const wanted = [...new Set(ids.filter((i): i is string => i !== null))];
  if (wanted.length === 0) return new Map();
  try {
    return new Map((await store.getCampaigns(orgId, wanted)).map((c) => [c.id, toCampaignRef(c)]));
  } catch (e) {
    console.warn(`Campaigns of sent messages could not be read: ${kindOf(e)}`);
    return undefined;
  }
}

/** The `campaign` field of one message view: the reference, `null` for a message sent outside a campaign, `undefined` (leave the field out) when the campaigns could not be read. */
export const campaignFieldOf = (refs: Map<string, CampaignRef> | undefined, campaignId: string | null): CampaignRef | null | undefined =>
  refs === undefined ? undefined : campaignId === null ? null : (refs.get(campaignId) ?? null);

/** The ACTIVE campaign the company is in now, or null. Throws when it cannot be read (see the header: Mark as sent must not guess). */
export async function activeCampaignRefOf(store: Store, orgId: string, companyId: string): Promise<CampaignRef | null> {
  const campaignId = (await store.getActiveCampaignIds(orgId, [companyId])).get(companyId);
  if (!campaignId) return null;
  const campaign = await store.getCampaign(orgId, campaignId);
  return campaign ? toCampaignRef(campaign) : null;
}

/** The same for a page that must not fail because of it: `undefined` when it could not be read. Never throws and logs the error KIND only. */
export async function readActiveCampaignRef(store: Store, orgId: string, companyId: string): Promise<CampaignRef | null | undefined> {
  try {
    return await activeCampaignRefOf(store, orgId, companyId);
  } catch (e) {
    console.warn(`The active campaign of a company could not be read: ${kindOf(e)}`);
    return undefined;
  }
}
