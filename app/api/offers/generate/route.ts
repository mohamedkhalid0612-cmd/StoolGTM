import { GenerateOffersInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { generateOffers } from "@/lib/server/offers-service";

/**
 * POST /api/offers/generate (admin): drafts the three offers of the current ICP version, or only the kinds listed (the rest stay untouched).
 * 201 with the offers, or 202 "waiting_for_ai" when the AI step runs through the development queue (CR-004). The body is optional.
 */
export const maxDuration = 120;

export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const text = await req.text();
  const input = text.trim() === "" ? {} : await parseBody(new Request(req.url, { method: "POST", body: text }), GenerateOffersInput);
  const outcome = await generateOffers(ctx, input);
  return json(outcome, "status" in outcome ? 202 : 201);
});
