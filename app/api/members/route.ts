import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { listMembers } from "@/lib/server/services";

/** GET /api/members (admin). */
export const GET = handle(async () => json(await listMembers(await requireRole("admin"))));
