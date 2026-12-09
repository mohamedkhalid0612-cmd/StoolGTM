import { IcpInput, SaveIcpInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { getIcpForPage } from "@/lib/server/cr012-fields";
import { handle, json, parseBody } from "@/lib/server/http";
import { saveIcp } from "@/lib/server/services";

/**
 * GET /api/icp (all roles): `current` (latest complete version), `draft` (a newer incomplete one or null) and every version, each with its
 * saver's email; for admins also the website reads used in the last 24 hours (CR-012 decision 15).
 */
export const GET = handle(async () => json(await getIcpForPage(await requireUser())));

/**
 * POST /api/icp (admin): always creates a new version. The body is a SaveIcpInput ({ criteria, profile?, base_version? }) or, as before,
 * an IcpInput (the criteria alone). The server sets every label; client labels, quotes and sources are ignored (CR-007).
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const text = await req.text();
  const again = () => new Request(req.url, { method: "POST", body: text });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const isSave = typeof raw === "object" && raw !== null && "criteria" in raw;
  const input = isSave ? await parseBody(again(), SaveIcpInput) : await parseBody(again(), IcpInput);
  return json(await saveIcp(ctx, input), 201);
});
