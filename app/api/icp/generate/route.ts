import { GenerateIcpInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { generateIcp } from "@/lib/server/services";

/**
 * POST /api/icp/generate (admin): reads the client's own website and saves a new ICP version (CR-003).
 * The body is optional: an empty body uses the website saved on the organization.
 */
export const maxDuration = 120;

export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const text = await req.text();
  const input = text.trim() === "" ? {} : await parseBody(new Request(req.url, { method: "POST", body: text }), GenerateIcpInput);
  return json(await generateIcp(ctx, input), 201);
});
