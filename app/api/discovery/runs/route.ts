import { StartDiscoveryInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { startDiscovery } from "@/lib/server/discovery-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/discovery/runs (admin): finds companies from the selected offer's ICP. 409 without a selected offer or a complete ICP, 429 when the daily
 * allowance is used, 503 when company search is not set up. Answers 201 with the new state (a failed run is a state with a plain message, not an error).
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const text = await req.text();
  // An empty body means no signals; unknown fields and unknown signal words are 400.
  const input = text.trim() === "" ? StartDiscoveryInput.parse({}) : await parseBody(new Request(req.url, { method: "POST", body: text }), StartDiscoveryInput);
  return json(await startDiscovery(ctx, input), 201);
});
