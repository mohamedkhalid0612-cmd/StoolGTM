/**
 * Colour contrast helpers for the design tokens (CR-012 decision 11, AC71). Pure functions, no DOM.
 *
 *   parsePalette(css)            -> { canvas: "#e6efee", ink: "#11262a", ... }   the `--p-*` block of app/globals.css
 *   contrastRatio("#fff", "#000") -> 21                                           WCAG 2.x ratio, 1 to 21
 *   TEXT_PAIRS / UI_PAIRS                                                         the pairs the token test checks
 *
 * The pairs are the contrast matrix of the approved palette board (G1, palette B "Deep Teal & Jade"), plus the measured
 * pairs that design-direction.md §2.1 and the elements board (G2) name, plus the pairs the CR-012 components use.
 * Text needs 4.5:1, UI parts (borders, focus rings, chart marks) 3:1 (WCAG 1.4.3 and 1.4.11).
 */

export const TEXT_MIN = 4.5;
export const UI_MIN = 3;

export interface ContrastPair {
  /** Token name without the `--p-` prefix: the text colour, or the UI part. */
  fg: string;
  /** Token name of the surface it sits on. */
  bg: string;
  /** Where the pair is used, in words (as on the palette board). */
  use: string;
}

/** Text pairs, at least 4.5:1. */
export const TEXT_PAIRS: readonly ContrastPair[] = [
  // Palette board (G1) matrix
  { fg: "ink", bg: "canvas", use: "Main text on page" },
  { fg: "ink-muted", bg: "surface", use: "Small text on card" },
  { fg: "ink-muted", bg: "surface-sunken", use: "Small text on grey pill" },
  { fg: "link", bg: "surface", use: "Link on card" },
  { fg: "on-brand", bg: "brand", use: "White on brand" },
  { fg: "on-accent", bg: "accent", use: "Ink on accent button" },
  { fg: "on-nav-active", bg: "nav-active", use: "Active nav pill text" },
  { fg: "on-insight", bg: "insight-2", use: "Insight card text" },
  { fg: "danger", bg: "danger-soft", use: "Error message" },
  { fg: "warning", bg: "warning-soft", use: "Warning message" },
  // Elements board (G2) and design-direction §2.1
  { fg: "on-accent", bg: "accent-strong", use: "Ink on accent button, hover" },
  { fg: "on-insight", bg: "insight-1", use: "Insight card text on the darkest insight colour" },
  // Used by the CR-012 components
  { fg: "ink-muted", bg: "canvas", use: "Loading words on the page" },
  { fg: "on-brand", bg: "brand-strong", use: "White on the primary button, hover" },
  { fg: "success", bg: "surface", use: "Change chip, better" },
  { fg: "warning", bg: "surface", use: "Change chip, worse" },
  { fg: "brand", bg: "surface", use: "Change chip, neutral; avatar letters on white" },
  { fg: "brand", bg: "accent-soft", use: "Chip and avatar letters" },
  { fg: "success", bg: "success-soft", use: "Success chip" },
  { fg: "on-brand", bg: "danger", use: "Unread count on the bell" },
  { fg: "ink", bg: "surface-sunken", use: "Grey pills and selected menu rows" },
];

/** UI parts (borders, rings, chart marks), at least 3:1. */
export const UI_PAIRS: readonly ContrastPair[] = [
  // Palette board (G1) matrix
  { fg: "line-strong", bg: "surface", use: "Input border" },
  { fg: "focus", bg: "canvas", use: "Focus ring" },
  { fg: "chart-2", bg: "surface", use: "Chart series 2" },
  { fg: "chart-5", bg: "surface", use: "Chart series 5" },
  // Elements board (G2): one focus rule for every control
  { fg: "focus", bg: "surface", use: "Focus ring on cards" },
  { fg: "focus-dark", bg: "insight-1", use: "Focus ring on dark surfaces" },
  { fg: "focus-dark", bg: "brand", use: "Focus ring on the brand card" },
  // Used by the CR-012 components
  { fg: "chart-1", bg: "surface", use: "Chart series 1 (this period line, hatched bars)" },
  { fg: "line-strong", bg: "canvas", use: "Filter pill border on the page" },
];

/** Reads every `--p-name: #hex;` declaration (the palette layer, the only raw colours in the app). Names keep their dashes. */
export function parsePalette(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /--p-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) out[m[1]] = m[2].toLowerCase();
  return out;
}

/** "#abc" or "#aabbcc" (an alpha channel is ignored) to [r, g, b] in 0..255. Throws on anything else. */
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace(/^#/, "");
  const full = h.length === 3 || h.length === 4 ? h.slice(0, 3).split("").map((c) => c + c).join("") : h.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Not a hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG 2.x relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two colours, 1 to 21 (order does not matter). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
