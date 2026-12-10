/**
 * Suppression and existing-client lists (FR-SUP-1 to FR-SUP-3, FR-SUP-5). Admin only for writes.
 * New suppression entries move matching companies to SUPPRESSED at once (subdomains match), then call the hooks that
 * cancel queued runs (M3) and void un-exported drafts (M5). New existing-client entries do the same for matching companies
 * (status BLOCKED_EXISTING_CLIENT, as the import gate would give a new company): an existing client never gets a draft.
 */
import type { ListEntries, ListEntryType, ListUploadResult, UploadListInput } from "@/lib/contracts";
import { FINAL_BLOCKING_STATUSES } from "@/lib/contracts";
import { EMAIL_REGEX } from "@/lib/contracts/email";
import { matchDomainList } from "@/lib/domain/gates";
import { normalizeCompanyDomain, normalizeEmail } from "@/lib/domain/normalize";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { cancelQueuedRunsForCompanies, voidUnexportedDraftsForCompanies } from "./m2-hooks";
import type { ListKind, NewListEntry } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TARGET: Record<ListKind, "suppression" | "client"> = { suppression: "suppression", clients: "client" };

export async function listEntries(ctx: SessionContext, kind: ListKind): Promise<ListEntries> {
  const { store } = await getDeps();
  return { entries: await store.listEntries(ctx.org.id, kind) };
}

function normalizeValue(type: ListEntryType, raw: string): string | null {
  if (type === "email") {
    const e = normalizeEmail(raw);
    return EMAIL_REGEX.test(e) && e.length <= 320 ? e : null;
  }
  const d = normalizeCompanyDomain(raw);
  return d.ok ? d.domain : null;
}

export async function uploadList(ctx: SessionContext, kind: ListKind, input: UploadListInput): Promise<ListUploadResult> {
  const { store } = await getDeps();
  if (kind === "clients" && input.type !== "domain") throw new ApiError("VALIDATION_FAILED", "The client list takes domains only.", { type: "Use domain for the client list" });

  let skippedInvalid = 0;
  let skippedExisting = 0;
  const existing = new Set((await store.listEntries(ctx.org.id, kind)).filter((e) => e.type === input.type).map((e) => e.value));
  const fresh = new Map<string, NewListEntry>();
  for (const raw of input.values) {
    const value = normalizeValue(input.type, raw);
    if (!value) skippedInvalid++;
    else if (existing.has(value) || fresh.has(value)) skippedExisting++;
    else fresh.set(value, { type: input.type, value });
  }

  const added = fresh.size > 0 ? await store.addEntries(ctx.org.id, kind, [...fresh.values()], input.reason ?? null, ctx.user.id) : [];
  skippedExisting += fresh.size - added.length; // a concurrent upload added it first

  let companiesSuppressed = 0;
  let companiesBlocked = 0;
  if (added.length > 0) {
    if (kind === "suppression") companiesSuppressed = await blockMatchingCompanies(ctx, added, "SUPPRESSED");
    else companiesBlocked = await blockMatchingCompanies(ctx, added, "BLOCKED_EXISTING_CLIENT");
  }

  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: kind === "suppression" ? "SUPPRESSION_ADDED" : "CLIENT_LIST_UPDATED",
    targetType: kind === "suppression" ? "suppression_list" : "client_list",
    details: {
      type: input.type,
      added: added.length,
      skipped_invalid: skippedInvalid,
      skipped_existing: skippedExisting,
      companies_suppressed: companiesSuppressed,
      ...(kind === "clients" ? { companies_blocked: companiesBlocked } : {}),
    },
  });
  return { added: added.length, skipped_invalid: skippedInvalid, skipped_existing: skippedExisting, companies_suppressed: companiesSuppressed };
}

/**
 * Moves the companies that match the new entries to `status` (SUPPRESSED for the suppression list, BLOCKED_EXISTING_CLIENT for the client list: the same outcome the
 * import gate gives a new company), then runs the hooks: queued runs are cancelled (M3) and every draft that has not left the product is voided (M5, FR-SUP-3; an
 * existing client must never receive a draft). A company that already has a final blocking status keeps it: its drafts were voided when it got that status.
 * Emails match through the contact addresses (suppression list only: the client list takes domains).
 */
async function blockMatchingCompanies(ctx: SessionContext, added: NewListEntry[], status: "SUPPRESSED" | "BLOCKED_EXISTING_CLIENT"): Promise<number> {
  const { store } = await getDeps();
  const domains = new Set(added.filter((e) => e.type === "domain").map((e) => e.value));
  const emails = new Set(added.filter((e) => e.type === "email").map((e) => e.value));
  const hits = new Set<string>();

  const companies = await store.companiesForSuppression(ctx.org.id);
  for (const c of companies) if (domains.size > 0 && matchDomainList(c.domain, domains)) hits.add(c.id);
  if (emails.size > 0) {
    for (const k of await store.listContactEmails(ctx.org.id)) if (emails.has(k.email.toLowerCase())) hits.add(k.companyId);
  }
  const move = companies.filter((c) => hits.has(c.id) && !FINAL_BLOCKING_STATUSES.includes(c.status)).map((c) => c.id);
  if (move.length === 0) return 0;

  await store.setCompaniesStatus(ctx.org.id, move, status);
  await cancelQueuedRunsForCompanies(ctx.org.id, move); // M3
  await voidUnexportedDraftsForCompanies(ctx.org.id, move); // M5
  return move.length;
}

export async function removeListEntry(ctx: SessionContext, kind: ListKind, id: string): Promise<void> {
  const { store } = await getDeps();
  if (!UUID.test(id)) throw notFound();
  const ok = await store.removeEntry(ctx.org.id, kind, id);
  if (!ok) {
    if (await store.existsInOtherOrg(TARGET[kind], id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: `${TARGET[kind]}_entry`, targetId: id });
    }
    throw notFound();
  }
  await store.audit({
    orgId: ctx.org.id,
    actor: ctx.user.id,
    action: kind === "suppression" ? "SUPPRESSION_REMOVED" : "CLIENT_LIST_UPDATED",
    targetType: `${TARGET[kind]}_entry`,
    targetId: id,
    details: kind === "clients" ? { removed: 1 } : {},
  });
}
