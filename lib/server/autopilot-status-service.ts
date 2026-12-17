/**
 * CR-018 phase F1: what the Autopilot is doing, as numbers (contract: GET /api/autopilot/status and GET /api/autopilot/summary, every role). The organization id comes from the session.
 * Nothing here holds a name, a link or a text: a state, fixed words for what blocks it, and counts.
 *
 * The state: OFF (not switched on), PAUSED (an Admin paused it), BLOCKED (on, but the LinkedIn companion cannot send now: `blocked_by` says why), or RUNNING. `blocked_by` is read from the
 * LinkedIn settings and the paired computers and is shown in every state, so an Admin can see before switching on what would stop it. A day is the calendar day in the LinkedIn time zone.
 *
 * CR-018 F2 to F4: `replies_waiting` is the number of replies a person has to look at (state HANDED_OVER) and `meetings_total` the companies with a meeting recorded (outcome MEETING), both counted from the
 * tables, never from the audit log. The two are extras: when one cannot be read (the replies table is not there yet), the status is still answered and leaves that number out.
 */
import { zonedDate } from "@/lib/domain/linkedin";
import type { AutopilotBlockedBy, AutopilotDaySummary, AutopilotState, AutopilotStatus, AutopilotSummaryQuery } from "@/lib/contracts";
import { linkedinAndDay } from "./autopilot-core";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { linkedinNow } from "./linkedin-clock";

/** Why the companion cannot send now, in the contract's order. */
export function blockedByOf(li: { enabled: boolean; paused: boolean; kill_switch: boolean }, devices: number): AutopilotBlockedBy[] {
  const out: AutopilotBlockedBy[] = [];
  if (!li.enabled) out.push("LINKEDIN_OFF");
  if (li.paused) out.push("LINKEDIN_PAUSED");
  if (li.kill_switch) out.push("LINKEDIN_KILL_SWITCH");
  if (devices < 1) out.push("NO_DEVICE");
  return out;
}

export const stateOf = (s: { enabled: boolean; paused: boolean } | null, blocked: readonly AutopilotBlockedBy[]): AutopilotState => (!s?.enabled ? "OFF" : s.paused ? "PAUSED" : blocked.length > 0 ? "BLOCKED" : "RUNNING");

/** GET /api/autopilot/status. */
export async function getAutopilotStatus(ctx: SessionContext): Promise<AutopilotStatus> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const { li, day } = await linkedinAndDay(store, org, linkedinNow());
  const [settings, devices, today, held, work] = await Promise.all([
    store.getAutopilotSettings(org),
    store.countActiveDevices(org),
    store.readAutopilotDay(org, day),
    store.listHeldDecisions(org, { limit: 1, offset: 0 }),
    store.listAutopilotWork(org, 0),
  ]);
  const blocked = blockedByOf(li, devices);
  const [replies, outreach] = await Promise.all([store.countRepliesByState(org).catch(() => null), store.outreachCounters(org, day).catch(() => null)]);
  return {
    state: stateOf(settings, blocked),
    blocked_by: blocked,
    today,
    held_total: held.total,
    waiting_for_contact: work.waiting_for_contact,
    ...(replies ? { replies_waiting: replies.HANDED_OVER } : {}),
    ...(outreach ? { meetings_total: outreach.meetings } : {}),
    last_tick_at: settings?.last_tick_at ? new Date(settings.last_tick_at).toISOString() : null,
  };
}

/** GET /api/autopilot/summary: one day's numbers (default: today in the LinkedIn time zone). */
export async function getAutopilotSummary(ctx: SessionContext, query: AutopilotSummaryQuery): Promise<AutopilotDaySummary> {
  const { store } = await getDeps();
  const { li } = await linkedinAndDay(store, ctx.org.id, linkedinNow());
  const day = query.day ?? zonedDate(linkedinNow(), li.timezone);
  return { day, numbers: await store.readAutopilotDay(ctx.org.id, day) };
}
