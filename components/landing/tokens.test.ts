import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * CR-012 rule for the landing and auth pages: colours come from the design tokens in app/globals.css, never from a hard-coded
 * value. This guard reads the source of every file these pages own and fails on a hex colour, an rgb(), rgba() or hsl() colour,
 * or the plain Tailwind white and black.
 */
const ROOT = process.cwd();
const FOLDERS = ["components/landing", "components/auth", "app/(ui)/(auth)", "app/(ui)/(protected)/onboarding"];
const FILES = ["app/(ui)/page.tsx"];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

const files = [...FOLDERS.flatMap((f) => sources(join(ROOT, f))), ...FILES.map((f) => join(ROOT, f))];

const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:text|bg|border|ring|fill|stroke|from|to|via|shadow|decoration)-(?:white|black)\b/;

describe("landing and auth pages use design tokens only", () => {
  it("finds the files it is meant to guard", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files.map((f) => [relative(ROOT, f).replace(/\\/g, "/"), f]))("%s has no hard-coded colour", (_name, file) => {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    const found = lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => RAW_COLOUR.test(l));
    expect(found.map(({ l, n }) => `${n}: ${l.trim()}`)).toEqual([]);
  });
});
