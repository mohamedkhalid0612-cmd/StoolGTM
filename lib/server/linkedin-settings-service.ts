/**
 * CR-016 phase E1: the companion's settings, pause and kill switch (contract: GET and PUT /api/linkedin/settings, POST /api/linkedin/control). The roles are decided by the routes (every
 * signed-in role reads; an Admin writes). The organization id comes from the session. The server enforces every number: a limit above its ceiling is refused here as well as by the schema
 * and the database. Nothing here talks to LinkedIn.
 *
 * CR-018: the three limits of the people search and the conversation read (`search_daily`, `search_hourly`, `reply_check_daily`) are saved within their ceilings like every other limit; a limit the
 * request leaves out keeps its saved value (the defaults of the contract for an organization that never saved one).
 *
 * Audit details: ids, the names of the fields that changed, the pause reason and counts. Never a value that came from a person's text.
 */
import { type LinkedinControlInput, type LinkedinSettingsInput, type LinkedinSettingsView } from "@/lib/contracts";
import { fullLimits, limitsWithinCeilings, toSettingsView } from "@/lib/domain/linkedin";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import { auditLinkedin, cancelOpenTask } from "./linkedin-core";
import { linkedinNow } from "./linkedin-clock";
import type { Store } from "./store";

const invalid = (fields: Record<string, string>): ApiError => new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);

async function viewOf(store: Store, orgId: string): Promise<LinkedinSettingsView> {
  return toSettingsView(await store.getLinkedinSettings(orgId), await store.countActiveDevices(orgId));
}

/** GET /api/linkedin/settings (every role). An organization that never saved settings gets the defaults, switched off. */
export async function getLinkedinSettings(ctx: SessionContext): Promise<LinkedinSettingsView> {
  const { store } = await getDeps();
  return viewOf(store, ctx.org.id);
}

/** The names of the top-level fields that differ: what the audit row says changed (field names, never values of a person's text). */
function changedFields(before: LinkedinSettingsInput, after: LinkedinSettingsInput): string[] {
  const out: string[] = [];
  for (const key of Object.keys(after) as (keyof LinkedinSettingsInput)[]) {
    if (key === "limits") {
      // a limit the request leaves out keeps the saved value: it is not a change
      const was = fullLimits(before.limits);
      const given = Object.fromEntries(Object.entries(after.limits).filter(([, v]) => v !== undefined));
      const now = { ...was, ...given };
      for (const limit of Object.keys(now) as (keyof typeof now)[]) if (was[limit] !== now[limit]) out.push(`limits.${limit}`);
    } else if (before[key] !== after[key]) out.push(key);
  }
  return out;
}

/** PUT /api/linkedin/settings (Admin). Switching the feature on is the Admin's decision; pause and kill switch are not touched here. */
export async function saveLinkedinSettings(ctx: SessionContext, input: LinkedinSettingsInput): Promise<LinkedinSettingsView> {
  const { store } = await getDeps();
  if (!limitsWithinCeilings(input.limits)) throw invalid({ limits: "A limit is above what the companion allows." }); // a second line after the schema
  const before = await store.getLinkedinSettings(ctx.org.id);
  const saved = await store.saveLinkedinSettings(ctx.org.id, input, ctx.user.id, linkedinNow().toISOString());
  const fields = before ? changedFields(before, input) : ["created"];
  await auditLinkedin(store, ctx.org.id, ctx.user.id, "LINKEDIN_SETTINGS_SAVED", { type: "linkedin_settings", id: ctx.org.id }, { changed: fields, enabled: saved.enabled });
  return viewOf(store, ctx.org.id);
}

/**
 * POST /api/linkedin/control (Admin). PAUSE and RESUME toggle the pause (a pause the server made itself, for a person to act or after repeated failures, is resumed here too); KILL stops
 * everything and cancels every queued and waiting task at once (a task a device already holds finishes); CLEAR_KILL lifts it. Each is idempotent: doing it twice changes and audits nothing
 * the second time (KILL still sweeps, so a sweep that was cut short is finished).
 */
export async function controlLinkedin(ctx: SessionContext, input: LinkedinControlInput): Promise<LinkedinSettingsView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const at = linkedinNow();
  const current = await store.getLinkedinSettings(org);
  switch (input.action) {
    case "PAUSE":
      if (!current?.paused) {
        await store.setLinkedinPause(org, { reason: "MANUAL" }, ctx.user.id, at.toISOString());
        await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_PAUSED", null, { reason: "MANUAL" });
      }
      break;
    case "RESUME":
      if (current?.paused) {
        await store.setLinkedinPause(org, null, ctx.user.id, at.toISOString());
        await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_RESUMED", null, { previous_reason: current.pause_reason });
      }
      break;
    case "KILL": {
      const newly = !current?.kill_switch;
      if (newly) await store.setLinkedinKillSwitch(org, true, ctx.user.id, at.toISOString()); // first: from this moment nothing is handed out
      let cancelled = 0;
      for (const t of await store.listTasksInStates(org, ["QUEUED", "WAITING_FOR_CONNECTION"], 1000)) {
        if (await cancelOpenTask(store, org, t, "KILL_SWITCH", at, ctx.user.id)) cancelled += 1;
      }
      if (newly) await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_KILL_SWITCH_SET", null, { cancelled });
      break;
    }
    case "CLEAR_KILL":
      if (current?.kill_switch) {
        await store.setLinkedinKillSwitch(org, false, ctx.user.id, at.toISOString());
        await auditLinkedin(store, org, ctx.user.id, "LINKEDIN_KILL_SWITCH_CLEARED", null, {});
      }
      break;
  }
  return viewOf(store, org);
}
