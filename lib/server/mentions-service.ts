/**
 * GET /api/companies/[id]/mentions (CR-008 Phase 1, all roles): the public mentions and the social links the company lists on its own site,
 * from the company's latest FINISHED run. The organization id comes from the session; another organization's company is 404 and audited.
 * Users only read; the rows are written by the research run (service role). Mentions are context, never used for a score.
 */
import type { MentionList } from "@/lib/contracts";
import { toMentionList } from "@/lib/domain/mentions";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { loadCompany } from "./research-service";

export async function getMentions(ctx: SessionContext, companyId: string): Promise<MentionList> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  return toMentionList(await store.loadMentions(ctx.org.id, company.id));
}
