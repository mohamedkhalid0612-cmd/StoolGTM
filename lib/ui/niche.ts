/**
 * Niche step helpers (owner request 2026-11-30). Pure functions, no React.
 * Exactly one niche per ICP version. It is either one of the customer industries the ICP already verified or text the owner typed, so it is
 * always From you. Saving it makes a new ICP version (every other criteria value and the profile stay as they are), so offers must be made again.
 */
import { NICHE_FIRST, SIZE_FIRST, SaveIcpInput, missingBeforeProgress, type IcpVersion } from "@/lib/contracts/icp";

export { NICHE_FIRST, SIZE_FIRST };

export const NICHE_HELP =
  "Your niche narrows the company search and the offers to one focus. Saving it makes a new ICP version, so offers have to be made again.";

/** The pick-one choices: the customer industries of this version, without blanks or repeats (case-insensitive), in the order the ICP lists them. */
export function nicheOptions(industries: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of industries) {
    const t = raw.trim();
    const k = t.toLowerCase();
    if (t.length >= 2 && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

export type NicheChoice = { kind: "pick"; value: string } | { kind: "own"; text: string };

export type NicheResult = { ok: true; niche: string } | { ok: false; error: string };

/** Checks what the owner picked or typed: 2 to 100 characters after trimming and collapsing spaces. */
export function validateNiche(choice: NicheChoice | null): NicheResult {
  if (!choice) return { ok: false, error: "Pick one of your industries, or type your own niche." };
  const raw = choice.kind === "pick" ? choice.value : choice.text;
  const niche = raw.replace(/\s+/g, " ").trim();
  if (niche.length === 0) return { ok: false, error: choice.kind === "own" ? "Type your niche, for example “cosmetic dentistry clinics”." : "Pick one of your industries, or type your own niche." };
  if (niche.length < 2) return { ok: false, error: "A niche needs at least 2 characters." };
  if (niche.length > 100) return { ok: false, error: "Keep your niche to 100 characters or fewer." };
  return { ok: true, niche };
}

export type NicheSave = { ok: true; input: SaveIcpInput } | { ok: false; error: string };

/** The save request: this version's criteria and profile unchanged, plus the niche, from `base_version`. The server labels it. */
export function buildNicheSave(version: IcpVersion, choice: NicheChoice | null): NicheSave {
  const v = validateNiche(choice);
  if (!v.ok) return v;
  const parsed = SaveIcpInput.safeParse({ criteria: { ...version.criteria, niche: v.niche }, ...(version.profile ? { profile: version.profile } : {}), base_version: version.version });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the niche and try again." };
  return { ok: true, input: parsed.data };
}

/** The initial choice of the editor: the saved niche as a pick when it is one of the industries, otherwise as typed text. */
export function initialNicheChoice(version: Pick<IcpVersion, "criteria">): NicheChoice | null {
  const n = version.criteria.niche;
  if (!n) return null;
  const match = nicheOptions(version.criteria.industries).find((o) => o.toLowerCase() === n.toLowerCase());
  return match ? { kind: "pick", value: match } : { kind: "own", text: n };
}

export const hasNiche = (v: Pick<IcpVersion, "criteria"> | null | undefined): boolean => !!v?.criteria.niche;

type Gate = Pick<IcpVersion["criteria"], "niche" | "employees_min" | "employees_max" | "employee_size_mode">;

/** What the ICP still lacks before offers and company search: each item is true when it is missing. */
export function missingItems(c: Gate): { niche: boolean; size: boolean } {
  return { niche: !c.niche, size: c.employee_size_mode !== "role_selection" && (c.employees_min === undefined || c.employees_max === undefined) };
}

/**
 * Why the Offers and Find companies steps are not reachable yet, or null when ready. One missing item uses the server's own message
 * (NICHE_FIRST, SIZE_FIRST); both missing are listed together.
 */
export function offersBlockedReason(c: Gate): string | null {
  const m = missingItems(c);
  if (m.niche && m.size) return "Choose your niche and your company size first";
  return missingBeforeProgress(c);
}

/** Is this one of the server's "fill this in first" messages? Then the page shows it as that message, not as a generic error. */
export const isProgressGateMessage = (message: string): boolean => message === NICHE_FIRST || message === SIZE_FIRST;

export const NICHE_SPECIFIC_HINT =
  "Be specific. A broad word like “startups” mostly finds lists and articles about startups. Names like “D2C beauty brands”, “B2B software companies” or “dental clinics” find real company websites.";

const BROAD_WORDS = new Set(["startups", "startup", "business", "businesses", "companies", "company", "sme", "smes", "enterprises", "brands"]);

/** A niche that is a single very broad word: one word of 10 letters or fewer, or a known catch-all word. Such a niche mostly finds lists and articles. */
export function isBroadNiche(niche: string | undefined | null): boolean {
  const t = (niche ?? "").trim().toLowerCase();
  if (!t) return false;
  const words = t.split(/\s+/);
  if (words.length !== 1) return false;
  return BROAD_WORDS.has(words[0]) || words[0].length <= 10;
}
