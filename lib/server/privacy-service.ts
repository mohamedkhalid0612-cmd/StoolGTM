/**
 * Milestone 6 (WS-BE-3), privacy: erase one saved contact (NFR-PRIV-4, the data-subject request).
 *
 * An Admin names a contact by its id and a kind. DELETION removes the person's data. OBJECTION does the same and also suppresses the company, the way the suppression list does it (the person
 * asked not to be contacted, so the company must not be written to again). The contact's LinkedIn tasks and replies go with it; the drafts that were tied to it lose the link (the draft text is
 * about the company and stays). A contact of another organization is 404, exactly like one that does not exist.
 *
 * Privacy rule: the answer holds counts and yes/no only. The audit row `CONTACT_ERASED` holds ids and counts only (never the name, the link or any text), and nothing here logs a row.
 *
 * Safe to repeat: a failure before the removal leaves the contact in place (the Admin asks again; the suppression is idempotent); once the contact is gone a second request is a 404.
 */
import type { EraseContactInput, EraseContactResult } from "@/lib/contracts/governance";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { notFound } from "./errors";
import { uploadList } from "./list-service";

/** The reason written on the suppression entry of an objection: a fixed sentence, no personal data. */
export const OBJECTION_ENTRY_REASON = "A contact objected to being contacted.";

export async function eraseContact(ctx: SessionContext, input: EraseContactInput): Promise<EraseContactResult> {
  const { store } = await getDeps();
  const orgId = ctx.org.id;
  const contact = await store.getContactForErase(orgId, input.contact_id);
  if (!contact) throw notFound();
  let suppressed = false;
  if (input.kind === "OBJECTION") {
    // the Admin's own suppression-list path (`uploadList`): the domain entry, the company moved to SUPPRESSED, research stopped and the drafts that have not left the product voided. It is idempotent.
    const company = await store.getRunCompany(orgId, contact.company_id);
    if (company && company.domain !== "") await uploadList(ctx, "suppression", { type: "domain", values: [company.domain], reason: OBJECTION_ENTRY_REASON });
    suppressed = (await store.getRunCompany(orgId, contact.company_id))?.status === "SUPPRESSED";
  }

  const counts = await store.eraseContactRows(orgId, contact.id);
  if (!counts.contact_removed) throw notFound(); // it was removed a moment ago by another request

  await store.audit({
    orgId,
    actor: ctx.user.id,
    action: "CONTACT_ERASED",
    targetType: "linkedin_contact",
    targetId: contact.id,
    details: {
      contact_id: contact.id,
      company_id: contact.company_id,
      kind: input.kind,
      tasks_removed: counts.tasks_removed,
      replies_removed: counts.replies_removed,
      drafts_unlinked: counts.drafts_unlinked,
      company_suppressed: suppressed,
    },
  });

  return {
    kind: input.kind,
    contact_removed: true,
    tasks_removed: counts.tasks_removed,
    replies_removed: counts.replies_removed,
    drafts_unlinked: counts.drafts_unlinked,
    company_suppressed: suppressed,
  };
}
