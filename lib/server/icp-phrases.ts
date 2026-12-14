/**
 * ICP phrases (decision roles, pain points, objections) as short plain strings for an AI job. Shared by the persona job (CR-014) and the draft job
 * (prompt draft-v2, decision P-43) so both clean them the same way. Pure: no database, no network.
 */
import type { IcpItem } from "@/lib/contracts";
import { emailsIn } from "@/lib/domain/draft-validator";
import { hasInjection } from "@/lib/research/injection";

/** A phrase that holds an email address, a web address or a phone number is contact data, not a short plain description: it is never given to the AI. */
const CONTACT_LIKE = /@|https?:\/\/|www\.|\+?\d[\d\s().-]{6,}\d/i;

/** At most this many phrases per list (the contracts' limit). */
export const ICP_PHRASES_MAX = 6;

/** ICP items as short plain strings: no contact data, nothing that reads like an instruction to an AI, no repeats, at most 6. */
export function plainIcpPhrases(items: readonly IcpItem[] | undefined): string[] {
  const out: string[] = [];
  for (const i of items ?? []) {
    const t = i.text.trim().replace(/\s+/g, " ");
    if (t === "" || t.length > 300 || CONTACT_LIKE.test(t) || hasInjection(t) || emailsIn(t).length > 0) continue;
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length === ICP_PHRASES_MAX) break;
  }
  return out;
}
