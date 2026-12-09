/**
 * Wording and small rules for the Offers page after the G3 choices (CR-012, Offers board). Pure, no React.
 * Choice numbers are from the Offers section of cr012-page-choices.md.
 *
 *  - O2 (9): "outreach" is dropped everywhere a selected offer is described, because outreach is not built.
 *  - Q2 (10): the page description says "choose one or two".
 *  - L2 (11): "Edited", with the explanation "This offer was changed after the AI drafted it."
 *  - N2 (12): a notice is amber when the server added a warning to act on, green otherwise.
 *  - G2 (15): people who cannot choose offers read only "It guides your lead generation."
 *  - S2 (16): a disabled select button on out-of-date offers says why.
 *  - H2 (17): headings count what is shown ("The two offers", "Compare the two offers").
 */

export const OFFERS_DESCRIPTION = "Three offers drafted for the customers your ICP describes. Compare them, change what you like, and choose one or two to guide your lead generation.";

/** The line in the "Select this offer?" dialog. The shared contract constant `SELECT_CONFIRMATION` still carries "and outreach messaging" (asserted by AC57). */
export const SELECT_CONFIRMATION_TEXT = "Your selected offer will be used to guide your lead generation.";

/** Tooltip of the "Selected" label on a card. */
export const SELECTED_TOOLTIP = "This offer will guide your lead generation.";

/** Tooltip of the "Edited" label on a card (the server does not say who edited). */
export const EDITED_TOOLTIP = "This offer was changed after the AI drafted it.";

/** Under each disabled select button while the offers are for an earlier ICP version. */
export const STALE_REASON = "Make offers for your current ICP first, then choose one.";

const WORD: Record<number, string> = { 2: "two", 3: "three" };

/** "three offers" / "two offers"; one offer is "the offer". Used in "The three offers" and "Compare the two offers". */
export function offerCountWords(n: number): string {
  if (n === 1) return "offer";
  return `${WORD[n] ?? String(n)} offers`;
}

/** The label above the cards: "The three offers", "The two offers", "The offer". */
export const offersLabel = (n: number): string => `The ${offerCountWords(n)}`;

/** The title of the comparison card: "Compare the three offers", "Compare the two offers". Not drawn for one offer (nothing to compare). */
export const compareTitle = (n: number): string => `Compare the ${offerCountWords(n)}`;

/** The green banner that stays while offers are selected (O2 and G2). `names` are the selected offers' names, in the order shown. */
export function selectedBanner(names: readonly string[], canChoose: boolean): { title: string; line: string } {
  const two = names.length > 1;
  const guide = two ? "They guide your lead generation." : "It guides your lead generation.";
  return {
    title: `Selected: ${names.join(" and ")}`,
    line: canChoose ? `${guide} ${two ? "You can change your choice at any time." : "You can select one more offer, or change your choice at any time."}` : guide,
  };
}

/** The notice right after an admin chose an offer. After the second, "You can select one more offer" is no longer true (O2). */
export function pickedNotice(name: string, selectedCount: number): { title: string; lines: string[] } {
  return {
    title: `You selected “${name}”`,
    lines: [selectedCount > 1 ? "Both selected offers now guide your lead generation. You can change your choice at any time." : "It will guide your lead generation. You can select one more offer, or find companies that match your ICP."],
  };
}

/** N2: amber when the server sent a warning to act on (the same texts), green otherwise. */
export const noticeToneFor = (warnings: readonly string[]): "ok" | "warn" => (warnings.length > 0 ? "warn" : "ok");

/** The offers the page treats as selected: none while they are for an earlier ICP version (the board shows 0 selected and no brand card then). */
export function pickedIds(selectedIds: readonly string[], stale: boolean): string[] {
  return stale ? [] : [...selectedIds];
}
