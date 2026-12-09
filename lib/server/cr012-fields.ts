/**
 * CR-012 decision 15: four additions to existing GET routes (approved at G3, no migration). Each route keeps today's role and organisation
 * checks: the SessionContext comes from `requireUser()` in the route, which runs before anything here reads the clock, and every read is
 * scoped by the verified organization id.
 *   - GET /api/icp: the email of who saved each version, for every role that reads the ICP (ICP choice H1); for admins only, the website
 *     reads used in the last 24 hours (ICP choices "show website reads" and C1).
 *   - GET /api/offers: the offer drafts used in the last 24 hours (Offers choice D1).
 *   - GET /api/companies?status=ON_HOLD: who placed each open hold (you, a teammate or automatically) and when (Holds and Lists choice 2 A).
 */
import { OFFER_GENERATIONS_PER_DAY, type ActorKind, type CompanyList, type CompanyListQuery, type IcpState, type IcpVersion, type OffersState, type UsageLast24Hours } from "@/lib/contracts";
import type { SessionContext } from "./auth";
import { listCompanies } from "./company-service";
import { getDeps } from "./deps";
import type { OpenHoldRow } from "./held-list-store";
import { getOffers } from "./offers-service";
import { getIcp, ICP_GENERATIONS_PER_DAY } from "./services";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The audit actions the cost guards count: `generateIcp` (services.ts) and `generateOffers` (offers-service.ts) count these with
 * `countAuditEvents` over the same rolling 24 hours, so the number shown is the number the next attempt is checked against.
 */
export const WEBSITE_READ_ACTION = "ICP_GENERATION_STARTED";
export const OFFER_DRAFT_ACTION = "OFFERS_GENERATION_STARTED";

/** Used in the last 24 hours, counted exactly as the cost guard counts (events written before the work starts, failures included). */
async function usedLast24Hours(orgId: string, action: string, limit: number): Promise<UsageLast24Hours> {
  const { store } = await getDeps();
  const since = new Date(Date.now() - DAY_MS).toISOString();
  return { used: await store.countAuditEvents(orgId, action, since), limit };
}

/**
 * GET /api/icp (all roles). Every version carries its saver's email: only admins may read the member list, so the server resolves it here
 * for every role. The saver ids come from the organization's own versions (written by the server from the verified session), so no other
 * organization's people are looked up. Null when no saver is recorded or the account is gone. `website_reads` is sent to admins only.
 */
export async function getIcpForPage(ctx: SessionContext): Promise<IcpState> {
  const { store } = await getDeps();
  const state = await getIcp(ctx);
  const savers = [...new Set(state.versions.map((v) => v.created_by).filter((id): id is string => !!id))];
  const emails = savers.length > 0 ? await store.emailsFor(savers) : {};
  const withEmail = (v: IcpVersion): IcpVersion => ({ ...v, created_by_email: (v.created_by ? emails[v.created_by] : undefined) || null });
  return {
    current: state.current ? withEmail(state.current) : null,
    draft: state.draft ? withEmail(state.draft) : null,
    versions: state.versions.map(withEmail),
    ...(ctx.roles.includes("admin") ? { website_reads: await usedLast24Hours(ctx.org.id, WEBSITE_READ_ACTION, ICP_GENERATIONS_PER_DAY) } : {}),
  };
}

/** GET /api/offers (all roles): today's state plus the offer drafts used in the last 24 hours. */
export async function getOffersForPage(ctx: SessionContext): Promise<OffersState> {
  const state = await getOffers(ctx);
  return { ...state, drafts: await usedLast24Hours(ctx.org.id, OFFER_DRAFT_ACTION, OFFER_GENERATIONS_PER_DAY) };
}

/**
 * Who placed a hold, as the person looking sees it. An import's hold (any reason other than MANUAL) is `automatic`, although `placed_by`
 * records the importing user; a manual hold is `you` when the viewer placed it, otherwise `teammate`.
 */
export function holdActor(hold: Pick<OpenHoldRow, "reason" | "placed_by">, viewerId: string): ActorKind {
  if (hold.reason !== "MANUAL") return "automatic";
  return hold.placed_by === viewerId ? "you" : "teammate";
}

/**
 * GET /api/companies (all roles). On the held list (`status=ON_HOLD`) each company carries its open hold's placer and time; every other
 * list is unchanged. The holds are read for the companies of this page of the organization only.
 */
export async function listCompaniesForPage(ctx: SessionContext, query: CompanyListQuery): Promise<CompanyList> {
  const list = await listCompanies(ctx, query);
  if (query.status !== "ON_HOLD") return list;
  const held = list.companies.filter((c) => c.status === "ON_HOLD").map((c) => c.id);
  if (held.length === 0) return list;
  const { store } = await getDeps();
  const open = new Map((await store.listOpenHolds(ctx.org.id, held)).map((h) => [h.company_id, h]));
  return {
    ...list,
    companies: list.companies.map((c) => {
      const h = c.status === "ON_HOLD" ? open.get(c.id) : undefined;
      return h ? { ...c, open_hold: { placed_by: holdActor(h, ctx.user.id), placed_at: new Date(h.placed_at).toISOString() } } : c;
    }),
  };
}
