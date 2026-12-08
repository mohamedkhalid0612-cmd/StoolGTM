import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contrastRatio, hexToRgb, parsePalette, relativeLuminance, TEXT_MIN, TEXT_PAIRS, UI_MIN, UI_PAIRS } from "./contrast";

// CR-012 decision 11 and AC71: the palette in app/globals.css keeps every text pair at 4.5:1 and every UI pair at 3:1.
const css = readFileSync(fileURLToPath(new URL("../../app/globals.css", import.meta.url)), "utf8");
const palette = parsePalette(css);

describe("contrast helpers", () => {
  it("measures the WCAG extremes and known values", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
    expect(contrastRatio("#0b474d", "#ffffff")).toBeCloseTo(10.38, 2); // white on brand (palette board)
    expect(contrastRatio("#ffffff", "#0b474d")).toBeCloseTo(contrastRatio("#0b474d", "#ffffff"), 10);
  });

  it("reads short and long hex, and rejects anything else", () => {
    expect(hexToRgb("#fff")).toEqual([255, 255, 255]);
    expect(hexToRgb("#11262A")).toEqual([17, 38, 42]);
    expect(relativeLuminance("#000")).toBe(0);
    expect(() => hexToRgb("teal")).toThrow();
  });

  it("parses only the --p-* palette declarations", () => {
    expect(parsePalette(":root { --p-ink: #11262A; --color-ink: var(--p-ink); --p-x: rgb(0 0 0); }")).toEqual({ ink: "#11262a" });
  });
});

describe("design tokens in app/globals.css (AC71)", () => {
  it("has a palette layer", () => {
    expect(Object.keys(palette).length).toBeGreaterThan(30);
  });

  it("defines every token the contrast matrix uses", () => {
    for (const p of [...TEXT_PAIRS, ...UI_PAIRS]) {
      expect(palette[p.fg], `--p-${p.fg} missing (${p.use})`).toMatch(/^#/);
      expect(palette[p.bg], `--p-${p.bg} missing (${p.use})`).toMatch(/^#/);
    }
  });

  it.each(TEXT_PAIRS.map((p) => [`${p.fg} on ${p.bg} (${p.use})`, p] as const))("text pair %s is at least 4.5:1", (_name, p) => {
    expect(contrastRatio(palette[p.fg], palette[p.bg])).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it.each(UI_PAIRS.map((p) => [`${p.fg} on ${p.bg} (${p.use})`, p] as const))("UI pair %s is at least 3:1", (_name, p) => {
    expect(contrastRatio(palette[p.fg], palette[p.bg])).toBeGreaterThanOrEqual(UI_MIN);
  });

  it("matches the measured values on the palette board (G1)", () => {
    const measured: Array<[string, string, number]> = [
      ["ink", "canvas", 13.45],
      ["ink-muted", "surface", 6.99],
      ["ink-muted", "surface-sunken", 5.67],
      ["link", "surface", 6.6],
      ["on-brand", "brand", 10.38],
      ["on-accent", "accent", 6.87],
      ["on-insight", "insight-2", 6.46],
      ["danger", "danger-soft", 5.85],
      ["warning", "warning-soft", 6.11],
      ["line-strong", "surface", 3.62],
      ["focus", "canvas", 5.64],
      ["chart-2", "surface", 4.13],
      ["chart-5", "surface", 4.96],
    ];
    for (const [fg, bg, want] of measured) expect(contrastRatio(palette[fg], palette[bg]), `${fg} on ${bg}`).toBeCloseTo(want, 1);
  });

  it("keeps ink-subtle out of small text: it is below 4.5:1 on white, so the matrix never lists it as a text pair", () => {
    expect(contrastRatio(palette["ink-subtle"], palette.surface)).toBeLessThan(TEXT_MIN);
    expect(TEXT_PAIRS.some((p) => p.fg === "ink-subtle")).toBe(false);
  });
});
