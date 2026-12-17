/**
 * CR-018 phase F1: the drafts the gate did not release (contract: GET /api/autopilot/held, Reviewer and Admin; a Researcher gets 403). Paged, oldest first, with the full total. The
 * organization id comes from the session. A row holds ids, the company's name, a fixed kind, the reasons (fixed words), and the band and overall number of the reader score; never the draft's
 * text and never a contact's name or link.
 *
 * Only a draft that still waits for a person is listed: once it is edited, rejected, approved or replaced it leaves the list. A draft whose only reason is a reader score that has not arrived
 * is not listed until it has waited 30 minutes (the tick records it then); it is released by itself when the score arrives.
 */
import { AUTOPILOT_HOLD_REASONS, type AutopilotHeldItem, type AutopilotHeldList, type AutopilotHeldQuery } from "@/lib/contracts";
import { hasAnyRole } from "@/lib/domain/roles";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";

const FORBIDDEN_MESSAGE = "Only a Reviewer or an Admin can see the held messages.";

const encodeCursor = (offset: number): string => Buffer.from(`o${offset}`, "utf8").toString("base64url");
function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const match = /^o(\d{1,9})$/.exec(text);
  if (!match) throw new ApiError("VALIDATION_FAILED", "Some filters are invalid.", { cursor: "This page marker is not valid. Start from the first page." });
  return Number(match[1]);
}

export async function listAutopilotHeld(ctx: SessionContext, query: AutopilotHeldQuery): Promise<AutopilotHeldList> {
  if (!hasAnyRole(ctx.roles, DRAFT_REVIEWER_ROLES)) throw new ApiError("FORBIDDEN", FORBIDDEN_MESSAGE);
  const { store } = await getDeps();
  const offset = decodeCursor(query.cursor);
  const { rows, total } = await store.listHeldDecisions(ctx.org.id, { limit: query.limit, offset });
  const items: AutopilotHeldItem[] = rows
    .map((r) => ({
      draft_id: r.draft_id,
      company: { id: r.company_id, name: r.company_name },
      draft_kind: r.draft_kind,
      held_at: new Date(r.first_held_at).toISOString(),
      reasons: AUTOPILOT_HOLD_REASONS.filter((x) => r.reasons.includes(x)),
      band: r.band,
      overall: r.overall,
    }))
    .filter((r) => r.reasons.length > 0);
  const next = offset + rows.length;
  return { items, next_cursor: next < total && rows.length > 0 ? encodeCursor(next) : null, total };
}
