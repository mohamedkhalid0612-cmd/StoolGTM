import { requireDevice } from "@/lib/server/companion-auth";
import { heartbeat } from "@/lib/server/companion-devices-service";
import { handle, json } from "@/lib/server/http";

/** POST /api/companion/heartbeat (device token only): the server's time, why the companion is idle (or ACTIVE), and how often it may ask for work. */
export const POST = handle(async (req: Request) => {
  const dev = await requireDevice(req);
  return json(await heartbeat(dev));
});
