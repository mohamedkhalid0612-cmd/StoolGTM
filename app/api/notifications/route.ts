import { NotificationListQuery } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { handle, json, parseQuery } from "@/lib/server/http";
import { listNotifications } from "@/lib/server/notifications-service";

/** GET /api/notifications?limit=&cursor=&unread_only= (all roles): the bell. The organization's events of the last 30 days, with the signed-in person's read flags. */
export const GET = handle(async (req: Request) => {
  const ctx = await requireUser();
  return json(await listNotifications(ctx, parseQuery(req, NotificationListQuery)));
});
