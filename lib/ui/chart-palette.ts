import type { CompanyStatus, HoldReason, ImportRowResult } from "@/lib/contracts/status";

/**
 * Chart colours and patterns, as literal class maps (CR-012 decision 11). Every swatch has a `pattern` (solid, hatched or
 * dotted), so series are never told apart by colour alone, and `words` that name it ("hatched teal") for keys and tests.
 * Classes come from app/globals.css: `pat-solid`, `pat-hatch`, `pat-dots` take their colour from `--sw`; `hatch` and
 * `hatch-soft` are the hatched fills of the elements board. Only tokens, never raw colours.
 *
 *   <span className={STATUS_SWATCH.ON_HOLD.className} />     a bar part, a legend square or a pill swatch
 *
 * Sources: Companies choice S1 (the 15 statuses, one shared list for every board), Import choice P1 (row results),
 * the Holds and Lists board (hold reasons), Home choice M1 and Find companies choice F1 (funnel bars), Home choice W1
 * (the searches-used warning).
 */
export type Pattern = "solid" | "hatch" | "dots";

export interface Swatch {
  /** Background classes for a bar part, a legend square or a dot. */
  className: string;
  pattern: Pattern;
  /** The look in words, for keys and tests: "dotted teal". */
  words: string;
}

/** Company status: one colour and pattern per status, the same on every board (Companies choice S1). */
export const STATUS_SWATCH: Readonly<Record<CompanyStatus, Swatch>> = {
  IMPORTED: { className: "pat-dots [--sw:var(--p-chart-2)]", pattern: "dots", words: "dotted teal" },
  QUEUED: { className: "pat-hatch [--sw:var(--p-chart-2)]", pattern: "hatch", words: "hatched teal" },
  RESEARCHING: { className: "pat-solid [--sw:var(--p-chart-2)]", pattern: "solid", words: "solid teal" },
  RESEARCHED: { className: "pat-solid [--sw:var(--p-chart-1)]", pattern: "solid", words: "solid dark teal" },
  NO_EVIDENCE: { className: "pat-solid [--sw:var(--p-chart-4)]", pattern: "solid", words: "solid sand" },
  RESTRICTED: { className: "pat-hatch [--sw:var(--p-chart-4)]", pattern: "hatch", words: "hatched sand" },
  UNREACHABLE: { className: "pat-dots [--sw:var(--p-chart-4)]", pattern: "dots", words: "dotted sand" },
  NEEDS_RESOLUTION: { className: "pat-solid [--sw:var(--p-chart-3)]", pattern: "solid", words: "solid jade" },
  ON_HOLD: { className: "pat-hatch [--sw:var(--p-chart-3)]", pattern: "hatch", words: "hatched jade" },
  SUPPRESSED: { className: "pat-solid [--sw:var(--p-chart-5)]", pattern: "solid", words: "solid grey" },
  BLOCKED_EXISTING_CLIENT: { className: "pat-hatch [--sw:var(--p-chart-5)]", pattern: "hatch", words: "hatched grey" },
  DUPLICATE: { className: "pat-dots [--sw:var(--p-chart-5)]", pattern: "dots", words: "dotted grey" },
  CANCELLED: { className: "pat-solid [--sw:var(--p-chart-6)]", pattern: "solid", words: "solid pale grey" },
  FAILED: { className: "pat-dots [--sw:var(--p-chart-1)]", pattern: "dots", words: "dotted dark teal" },
  CAP_REACHED: { className: "pat-hatch [--sw:var(--p-chart-6)]", pattern: "hatch", words: "hatched pale grey" },
};

/**
 * Import and add-by-hand results (Import choice P1): Accepted hatched dark teal, Rejected solid red; the other four share a
 * name with a company status and take its colour and pattern. On hold keeps the thin edge the Import board draws.
 */
export const IMPORT_SWATCH: Readonly<Record<ImportRowResult, Swatch>> = {
  ACCEPTED: { className: "hatch", pattern: "hatch", words: "hatched dark teal" },
  REJECTED_INVALID: { className: "pat-solid [--sw:var(--p-danger)]", pattern: "solid", words: "solid red" },
  ON_HOLD: {
    className: "pat-hatch [--sw:var(--p-chart-3)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-ink)_18%,transparent)]",
    pattern: "hatch",
    words: "hatched jade",
  },
  SUPPRESSED: STATUS_SWATCH.SUPPRESSED,
  BLOCKED_EXISTING_CLIENT: STATUS_SWATCH.BLOCKED_EXISTING_CLIENT,
  DUPLICATE: STATUS_SWATCH.DUPLICATE,
};

/** Why companies are held (Holds and Lists board, reason card). */
export const HOLD_SWATCH: Readonly<Record<HoldReason, Swatch>> = {
  PERSONAL_DATA_RISK: { className: "pat-dots [--sw:var(--p-chart-3)]", pattern: "dots", words: "dotted jade" },
  REGION_RULES_UNKNOWN: { className: "pat-hatch [--sw:var(--p-chart-1)]", pattern: "hatch", words: "hatched dark teal" },
  MANUAL: { className: "pat-dots [--sw:var(--p-chart-6)]", pattern: "dots", words: "dotted pale grey" },
};

/**
 * Funnel steps drawn as bars (Home choice M1 and Find companies choice F1 on phones): every step hatched jade, the step
 * the label talks about (shortlisted) hatched dark teal. The desktop funnel draws its own faces (FunnelChart).
 */
export const FUNNEL_SWATCH = {
  step: { className: "hatch-soft", pattern: "hatch", words: "hatched jade" },
  active: { className: "hatch", pattern: "hatch", words: "hatched dark teal" },
} as const satisfies Record<string, Swatch>;

/**
 * Progress bar fills (elements board F): the default hatched dark teal, a softer jade, and the warning fill that "Searches
 * used" turns to from 20 of 25 (Home choice W1), which always comes with the words "Few searches left".
 */
export const BAR_SWATCH = {
  default: { className: "hatch", pattern: "hatch", words: "hatched dark teal" },
  soft: { className: "hatch-soft", pattern: "hatch", words: "hatched jade" },
  warning: { className: "pat-hatch [--sw:var(--p-warning)] [--sw-mix:55%]", pattern: "hatch", words: "hatched amber" },
} as const satisfies Record<string, Swatch>;
