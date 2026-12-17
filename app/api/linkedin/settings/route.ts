import { LinkedinSettingsInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { getLinkedinSettings, saveLinkedinSettings } from "@/lib/server/linkedin-settings-service";

/** GET /api/linkedin/settings (all roles, own organization only): the companion's settings, limits, pause and kill switch; the defaults, switched off, when none were saved. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getLinkedinSettings(ctx));
});

/** PUT /api/linkedin/settings (Admin): saves the settings. Every limit is bounded by its ceiling (400 above it). Pause and kill switch are not changed here. */
export const PUT = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, LinkedinSettingsInput);
  return json(await saveLinkedinSettings(ctx, input));
});
