/**
 * Company size choices (owner request 2026-12-01): the minimum and maximum employees are picked from dropdowns, never typed.
 * One list for both. A saved value that is not in the list (for example read from the website: 85) is added as an option so nothing is lost.
 */
export const SIZE_VALUES: readonly number[] = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 10000, 50000];

export const SIZE_BOTH_REQUIRED = "Choose both the minimum and the maximum.";

export interface SizeOption {
  value: string;
  label: string;
}

const opt = (n: number): SizeOption => ({ value: String(n), label: n.toLocaleString("en-GB") });

/** The values to offer: the list plus the saved value when it is not in the list, ascending. */
function withSaved(saved: string): number[] {
  const n = Number(saved);
  const all = new Set<number>(SIZE_VALUES);
  if (saved.trim() !== "" && Number.isInteger(n) && n >= 1) all.add(n);
  return [...all].sort((a, b) => a - b);
}

export function minOptions(savedMin: string): SizeOption[] {
  return withSaved(savedMin).map(opt);
}

/** The maximum offers only values at or above the chosen minimum (all values while no minimum is chosen). */
export function maxOptions(chosenMin: string, savedMax: string): SizeOption[] {
  const min = chosenMin.trim() === "" ? 0 : Number(chosenMin);
  return withSaved(savedMax)
    .filter((n) => n >= min)
    .map(opt);
}

/** After the minimum changes: keep the maximum only while it is still at or above the minimum. */
export function maxAfterMinChange(newMin: string, currentMax: string): string {
  if (currentMax === "" || newMin === "") return currentMax;
  return Number(currentMax) >= Number(newMin) ? currentMax : "";
}
