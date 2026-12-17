/**
 * CR-016 phase E1: the one change the LinkedIn companion makes to a draft. When the companion reports a message as DELIVERED, the draft that a person approved and queued leaves the
 * product exactly as it does when a person copies it: APPROVED becomes EXPORTED (the same compare-and-set `transitionDraft`, the same `exported_at`), and `DRAFT_EXPORTED` is audited like
 * the CSV export does. It lives in a `draft-*.ts` file because only the draft modules may name the approved state (tests/security/drafts-m5.test.ts group C).
 *
 * The companion never approves, edits, rejects or revokes a draft, and never moves it to any other state. Nothing here puts a draft's text, subject or evidence into an audit row.
 */
import type { DraftRow } from "@/lib/domain/draft-facts";
import { isApprovedDraft } from "@/lib/domain/draft-linkedin";
import type { Store } from "./store";

/** `moved`: this call exported it. `already`: it was exported before (a person copied it, or an earlier call). `unavailable`: it is in no state a delivered message may come from. */
export type CompanionExport = "moved" | "already" | "unavailable";

export async function exportDraftForCompanion(store: Store, a: { orgId: string; actorId: string | null; row: DraftRow; at: Date }): Promise<{ result: CompanionExport; row: DraftRow }> {
  if (a.row.state === "EXPORTED") return { result: "already", row: a.row };
  if (!isApprovedDraft(a.row)) return { result: "unavailable", row: a.row };
  const moved = await store.transitionDraft(a.orgId, a.row.id, ["APPROVED"], "EXPORTED", { exported_at: a.at.toISOString() });
  if (!moved) {
    const again = await store.getDraft(a.orgId, a.row.id); // a person copied it a moment ago: it is exported, which is what is needed
    return { result: again?.state === "EXPORTED" ? "already" : "unavailable", row: again ?? a.row };
  }
  await store.audit({
    orgId: a.orgId,
    actor: a.actorId,
    action: "DRAFT_EXPORTED",
    targetType: "draft",
    targetId: moved.id,
    details: { company_id: moved.company_id, version: moved.version, ...(moved.sequence === 2 ? { sequence: 2 } : {}), format: "linkedin_companion", first_export: true },
  });
  return { result: "moved", row: moved };
}
