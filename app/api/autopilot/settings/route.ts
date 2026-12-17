import { AutopilotSettingsInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { getAutopilotSettings, saveAutopilotSettings } from "@/lib/server/autopilot-settings-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** GET /api/autopilot/settings (all roles, own organization only): the settings and the ceilings; the defaults, switched off, when none were saved. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getAutopilotSettings(ctx));
});

/** PUT /api/autopilot/settings (Admin): saves the settings. Switching it on needs the typed phrase (409 AUTOPILOT_CONFIRMATION_REQUIRED without it). Every number is bounded by its ceiling (400 above it). */
export const PUT = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, AutopilotSettingsInput);
  return json(await saveAutopilotSettings(ctx, input));
});
