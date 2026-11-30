/**
 * Offers, pure rules (CR-007, M4d). No I/O. The services call these; the unit tests cover them.
 * Offers belong to ONE ICP version; a newer complete ICP makes older offers stale; one selection per ICP version.
 */
import {
  GUARANTEE_LABEL,
  IcpInput,
  isIcpComplete,
  LeadGenContext,
  Offer,
  OFFER_KINDS,
  type IcpItem,
  type IcpProfile,
  type IcpVersion,
  type OfferBasis,
  type OfferKind,
  type OffersState,
} from "@/lib/contracts";
import { buildQualification } from "./icp-analysis";

/** Shown with the offers when the ICP states no customer problem or outcome (decision 6 of the kickoff). */
export const NO_PROBLEMS_WARNING = "Your ICP has no stated customer problems, so these offers are built from what you sell. Add problems to your ICP for sharper offers.";

/** What an offer stores besides the row columns: the Offer without id, ICP version, status and timestamps. */
export type OfferContent = Record<string, unknown> & { kind: OfferKind };

export interface OfferRow {
  id: string;
  icp_version: number;
  kind: OfferKind;
  content: OfferContent;
  status: "DRAFT" | "EDITED";
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface OfferSelectionRow {
  id: string;
  icp_version: number;
  offer_id: string;
  offer_kind: OfferKind;
  selected_by: string | null;
  selected_at: string;
}

/** The stored form of an offer: everything the row does not hold in its own columns. */
export function contentOf(offer: Offer): OfferContent {
  const { id: _id, icp_version: _v, status: _s, created_at: _c, updated_at: _u, ...rest } = offer;
  void _id;
  void _v;
  void _s;
  void _c;
  void _u;
  return rest as OfferContent;
}

/** A stored row as the API shape; null when the stored content no longer fits the contract (it is then left out, never shown half-formed). */
export function toOffer(row: OfferRow): Offer | null {
  const parsed = Offer.safeParse({
    ...row.content,
    kind: row.kind,
    id: row.id,
    icp_version: row.icp_version,
    status: row.status,
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  });
  return parsed.success ? parsed.data : null;
}

/** What generation needs from an ICP version: its criteria and profile, and whether any customer problem or outcome is stated. */
export interface OfferIcpInput {
  icp_version: number;
  criteria: IcpInput;
  profile: IcpProfile;
  hasProblems: boolean;
}

const emptyProfile = (): IcpProfile => ({ offering: [], customer_type: null, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] });

/** Null for an incomplete ICP (offers need a complete one). An older version without a profile gets an empty profile: offers then rest on the criteria alone. */
export function icpToOfferInput(v: IcpVersion): OfferIcpInput | null {
  if (!isIcpComplete(v)) return null;
  const criteria = IcpInput.safeParse(v.criteria);
  if (!criteria.success) return null;
  const profile = v.profile ?? emptyProfile();
  return { icp_version: v.version, criteria: criteria.data, profile, hasProblems: profile.pain_points.length > 0 || profile.desired_outcomes.length > 0 };
}

/** The ICP items an offer can be based on, by section, as plain text. */
export function basisTexts(profile: IcpProfile, section: OfferBasis["section"]): string[] {
  return profile[section].map((i) => i.text);
}

/** Keeps only the `based_on` entries whose text exists in that section of the ICP (exact, case-insensitive); the rest are dropped (decision 6). */
export function groundBasedOn(basedOn: readonly OfferBasis[], profile: IcpProfile): OfferBasis[] {
  const out: OfferBasis[] = [];
  for (const b of basedOn) {
    const hit = basisTexts(profile, b.section).find((t) => t.trim().toLowerCase() === b.text.trim().toLowerCase());
    if (hit !== undefined && !out.some((o) => o.section === b.section && o.text === hit)) out.push({ section: b.section, text: hit });
  }
  return out;
}

/** The user's own purchasing items: the only place a price may come from (decision 5). */
export const fromYouPurchasing = (profile: IcpProfile): IcpItem[] => profile.purchasing.filter((i) => i.label === "FROM_YOU");

/** `pricing_model` is kept only when it quotes a From-you purchasing item (exact, case-insensitive); otherwise null. */
export function sanitizePricing(value: string | null | undefined, profile: IcpProfile): string | null {
  if (!value) return null;
  const hit = fromYouPurchasing(profile).find((i) => i.text.trim().toLowerCase() === value.trim().toLowerCase());
  return hit ? hit.text : null;
}

/** The server sets the approval flag and the label on every risk reversal, whatever the model or the client sent. */
export function stampRiskReversal<T extends object>(body: T): T {
  const rr = (body as { risk_reversal?: unknown }).risk_reversal;
  if (typeof rr !== "object" || rr === null) return body;
  return { ...body, risk_reversal: { ...(rr as object), requires_approval: true, label: GUARANTEE_LABEL } };
}

/**
 * The offers of the current ICP version, or, when none exist for it yet, those of the newest older version marked stale.
 * `stale` is true exactly when the shown offers were made from an older version than the current complete one.
 */
export function offersState(input: { currentVersion: number | null; rows: readonly OfferRow[]; selectedOfferIds: readonly string[] }): OffersState {
  const { currentVersion, rows } = input;
  const withVersion = (v: number) => rows.filter((r) => r.icp_version === v);
  let shown: number | null = null;
  if (currentVersion !== null && withVersion(currentVersion).length > 0) shown = currentVersion;
  else {
    const older = rows.filter((r) => currentVersion === null || r.icp_version < currentVersion).map((r) => r.icp_version);
    if (older.length > 0) shown = Math.max(...older);
  }
  const offers: Offer[] =
    shown === null
      ? []
      : OFFER_KINDS.flatMap((k) => {
          const row = withVersion(shown).find((r) => r.kind === k);
          const offer = row ? toOffer(row) : null;
          return offer ? [offer] : [];
        });
  const unreadable = shown === null ? 0 : withVersion(shown).length - offers.length;
  const stale = shown !== null && currentVersion !== null && shown < currentVersion;
  const ids = shown !== null && !stale ? input.selectedOfferIds.filter((id) => offers.some((o) => o.id === id)) : [];
  const ordered = OFFER_KINDS.flatMap((k) => offers.filter((o) => o.kind === k && ids.includes(o.id)).map((o) => o.id));
  return { current_icp_version: currentVersion, icp_version: shown, offers, selected_offer_id: ordered[0] ?? null, selected_offer_ids: ordered, stale, unreadable };
}

/** The kinds to make: absent or empty means all three; duplicates are removed; the order is fixed. */
export function kindsToMake(kinds: readonly OfferKind[] | undefined): OfferKind[] {
  const set = new Set(kinds ?? []);
  return set.size === 0 ? [...OFFER_KINDS] : OFFER_KINDS.filter((k) => set.has(k));
}

/** A regenerate of some kinds is possible only when the ICP version already has the other kinds (a set is always three offers). */
export function canRegenerate(kinds: readonly OfferKind[], existing: readonly OfferRow[], icpVersion: number): boolean {
  if (kinds.length === OFFER_KINDS.length) return true;
  const have = new Set(existing.filter((r) => r.icp_version === icpVersion).map((r) => r.kind));
  return OFFER_KINDS.filter((k) => !kinds.includes(k)).every((k) => have.has(k));
}

/** The current selection of an ICP version: the newest selection row. History rows stay (insert-only). Null when there is none. */
export function currentSelection(selections: readonly OfferSelectionRow[], icpVersion: number): OfferSelectionRow | null {
  const rows = selections.filter((s) => s.icp_version === icpVersion);
  return rows.length === 0 ? null : rows.reduce((a, b) => (b.selected_at >= a.selected_at ? b : a));
}

/**
 * The current selection SET of an ICP version: every row written together in the newest selection (one statement, one time). A selection of two
 * offers is two rows with the same `selected_at`. Older single selections are sets of one. History rows stay (insert-only).
 */
export function currentSelectionSet(selections: readonly OfferSelectionRow[], icpVersion: number): OfferSelectionRow[] {
  const rows = selections.filter((s) => s.icp_version === icpVersion);
  if (rows.length === 0) return [];
  const newest = rows.reduce((a, b) => (b.selected_at > a ? b.selected_at : a), rows[0]!.selected_at);
  return rows.filter((s) => s.selected_at === newest);
}

/** Why an offer cannot be selected, or null when it can. Only an offer of the current ICP version can be chosen. */
export function selectionBlock(offer: { icp_version: number }, currentVersion: number | null): string | null {
  if (currentVersion === null) return "Finish your ICP before choosing an offer.";
  if (offer.icp_version !== currentVersion) return "These offers were made for an earlier version of your ICP. Make offers for your current ICP, then choose one.";
  return null;
}

export const CHOOSE_FIRST = "Choose an offer first";

/** What lead discovery and later drafting receive (AC59). Qualification comes from the stored analysis, or is rebuilt from the criteria on older versions. */
export function buildLeadGenContext(v: IcpVersion, offer: Offer, selected: readonly Offer[] = [offer]): LeadGenContext | null {
  const input = icpToOfferInput(v);
  if (!input) return null;
  const qualification = v.analysis?.qualification ?? buildQualification(input.criteria);
  return { icp_version: v.version, offer, offers: selected.length > 0 ? [...selected] : [offer], criteria: input.criteria, qualification, profile: input.profile };
}
