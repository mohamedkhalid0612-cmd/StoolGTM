import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { me } from "@/lib/server/services";

/** GET /api/me: 404 ORG_NOT_FOUND when the user has no organization yet. */
export const GET = handle(async () => json(me(await requireUser())));
