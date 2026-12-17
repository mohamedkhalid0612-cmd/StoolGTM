/**
 * Milestone 6, caps and usage (FR-CAP-1 to FR-CAP-3, AC32). The one place that answers "is there room for one more?" for every capped unit of work, and the usage view of GET /api/usage.
 *
 * Rules (the contract is lib/contracts/governance.ts):
 *  - Caps are counted per organization (the organization id is the caller's, never from input).
 *  - A NEW unit of work is refused at the limit with `CAP_REACHED` (409). Work that already started finishes: nothing here stops a task, a run or a draft that is in flight (the check runs
 *    when the work is asked for, never when it is saved).
 *  - A person and the Autopilot share the same check. The Autopilot never sees an error: it asks `hasRoomFor` and skips the work for the day (see `autopilot-tick-service.ts`).
 *  - Each refusal writes ONE audit row `CAP_REACHED` per organization, metric and day (`details.day`), with the metric, the limit and the number used. Never a name, a link or a text.
 *
 * Privacy rule: ids, fixed words and numbers only, in the usage view, the audit row, the error and every log line (there is no log line here).
 */
import { CAP_METRICS, capReachedMessage, type CapMetric, type UsageView } from "@/lib/contracts/governance";
import { buildUsageView, capDay, capsOf, hasRoom, type OrgCaps } from "@/lib/domain/caps";
import { usagePeriod } from "@/lib/domain/run";
import { uid, type ActingContext } from "./actor";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import type { Store } from "./store";

/** Who asks for the new unit of work: the organization and the person (null for the system). */
export interface CapAsker {
  orgId: string;
  actor: string | null;
  /** True when the Autopilot asks (recorded in the audit row so the Admin can tell). */
  system: boolean;
}

export const askerOf = (ctx: ActingContext): CapAsker => ({ orgId: ctx.org.id, actor: uid(ctx), system: uid(ctx) === null });

/** The limits of the organization: its own numbers where it has them, the defaults otherwise. */
export async function loadCaps(store: Store, orgId: string): Promise<OrgCaps> {
  return capsOf(await store.readOrgCapsJson(orgId));
}

/** How much of a metric the organization has used right now. The monthly ones come from the counters; the company total is counted; the two size limits are per unit, so 0. */
export async function usedOf(store: Store, orgId: string, metric: CapMetric, at: Date): Promise<number> {
  if (metric === "research_runs" || metric === "drafts") return store.getUsage(orgId, usagePeriod(at), metric);
  if (metric === "active_companies") return store.countCompaniesOf(orgId);
  return 0;
}

/** The error a person gets (409 CAP_REACHED). `fields.metric` names the metric. */
export function capReachedError(metric: CapMetric, extra?: Record<string, string>): ApiError {
  return new ApiError("CAP_REACHED", capReachedMessage(metric), { metric, ...extra });
}

/** Memory of the days already recorded (per store), so a burst of refusals does not even read the log. The log check below is the authority across processes. */
const recordedBy = new WeakMap<object, Set<string>>();
const RECORDED_MAX = 5000;

/** Writes the one audit row of this organization, metric and day. Bookkeeping: a failure here never changes the refusal. */
async function recordRefusal(store: Store, who: CapAsker, metric: CapMetric, used: number, limit: number, at: Date): Promise<void> {
  const day = capDay(at);
  const key = `${who.orgId}|${metric}|${day}`;
  let recorded = recordedBy.get(store);
  if (!recorded) recordedBy.set(store, (recorded = new Set<string>()));
  if (recorded.has(key)) return;
  try {
    if (!(await store.hasCapRefusalOn(who.orgId, metric, day))) {
      await store.audit({
        orgId: who.orgId,
        actor: who.actor,
        action: "CAP_REACHED",
        targetType: "organization",
        targetId: who.orgId,
        details: { metric, limit, used, day, writer: who.system ? "autopilot" : "person" },
      });
    }
    if (recorded.size >= RECORDED_MAX) recorded.clear();
    recorded.add(key);
  } catch {
    // no log line on purpose: the audit write already logs the database error code, and nothing here may hold more than ids and numbers
  }
}

export interface RoomOptions {
  /** How many units are asked for at once (a whole import asks for all its new companies). Default 1. */
  adding?: number;
  /** The clock (tests). */
  at?: Date;
}

/**
 * Is there room for `adding` more units of this metric? When not, the refusal is recorded (once a day) and `false` is returned. This is the Autopilot's question; a person's call uses `requireRoom`.
 */
export async function hasRoomFor(store: Store, who: CapAsker, metric: CapMetric, opts: RoomOptions = {}): Promise<boolean> {
  const at = opts.at ?? new Date();
  const caps = await loadCaps(store, who.orgId);
  const limit = caps[metric];
  const used = await usedOf(store, who.orgId, metric, at);
  if (hasRoom(used, limit, opts.adding ?? 1)) return true;
  await recordRefusal(store, who, metric, used, limit, at);
  return false;
}

/** Like `hasRoomFor`, but a refusal is the 409 `CAP_REACHED` error (a person's request). */
export async function requireRoom(store: Store, who: CapAsker, metric: CapMetric, opts: RoomOptions = {}): Promise<void> {
  if (!(await hasRoomFor(store, who, metric, opts))) throw capReachedError(metric);
}

/** The import size limit (rows in one file): refused before anything is saved. */
export async function requireImportSize(store: Store, who: CapAsker, rows: number, at: Date = new Date()): Promise<void> {
  const limit = (await loadCaps(store, who.orgId)).import_rows;
  if (rows <= limit) return;
  await recordRefusal(store, who, "import_rows", rows, limit, at);
  throw new ApiError("CAP_REACHED", `${capReachedMessage("import_rows")} The file has ${rows} rows; the limit is ${limit} rows per import.`, { metric: "import_rows" });
}

/** GET /api/usage (all roles): the numbers of the caller's organization. Numbers and fixed sentences only. */
export async function getUsageView(ctx: SessionContext, at: Date = new Date()): Promise<UsageView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const caps = await loadCaps(store, org);
  const used: Partial<Record<CapMetric, number>> = {};
  for (const m of CAP_METRICS) used[m] = await usedOf(store, org, m, at);
  return buildUsageView(at, used, caps);
}
