/**
 * CSV / spreadsheet formula injection (WS-SEC M2; FR-IMP-7; finding SEC-F07).
 * Imported cells starting with = + - @ (or tab / CR) must stay DATA: stored unchanged, neutralized on export.
 */
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { isFormulaLike, neutralizeCell, toSafeCsvCell, toSafeCsvRow } from "@/lib/security/csv";

describe("isFormulaLike / neutralizeCell", () => {
  const dangerous = ["=SUM(A1:A9)", "+1+1", "-2+3", "@SUM(1)", "\t=1", "\r=1", " =1", " @x", '=HYPERLINK("http://evil.example","x")', "=cmd|' /C calc'!A0"];
  for (const c of dangerous) {
    it(`neutralizes ${JSON.stringify(c)}`, () => {
      expect(isFormulaLike(c)).toBe(true);
      expect(neutralizeCell(c).startsWith("'")).toBe(true);
      expect(neutralizeCell(c)).toBe(`'${c}`);
    });
  }
  for (const c of ["Acme Ltd", "acme-co.example", "a=b", "1+1", "ok@example.com", "", "'=already quoted", "Müller & Söhne"]) {
    it(`leaves ${JSON.stringify(c)} unchanged`, () => {
      expect(isFormulaLike(c)).toBe(false);
      expect(neutralizeCell(c)).toBe(c);
    });
  }
});

describe("toSafeCsvCell / toSafeCsvRow", () => {
  it("quotes commas, quotes and newlines (RFC 4180) after neutralizing", () => {
    expect(toSafeCsvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(toSafeCsvCell("=1+1,2")).toBe(`"'=1+1,2"`);
    expect(toSafeCsvCell("line1\nline2")).toBe('"line1\nline2"');
  });
  it("keeps numbers as numbers (a negative number is not a formula) and null as empty", () => {
    expect(toSafeCsvCell(-5)).toBe("-5");
    expect(toSafeCsvCell(null)).toBe("");
    expect(toSafeCsvCell(undefined)).toBe("");
  });
  it("round-trips through a CSV parser: no exported cell starts with a trigger character", () => {
    const row = ["=cmd|' /C calc'!A0", "+SUM(1)", "-1+1", "@A1", "plain", "x,y"];
    const parsed = Papa.parse<string[]>(toSafeCsvRow(row)).data[0];
    expect(parsed).toHaveLength(row.length);
    for (const cell of parsed) expect(/^[=+\-@\t\r]/.test(cell)).toBe(false);
    expect(parsed[4]).toBe("plain");
    expect(parsed[5]).toBe("x,y");
  });
});

describe("import side: the parser keeps hostile cells as data", () => {
  const csv = 'company_name,domain,notes\n"=HYPERLINK(""http://evil.example"",""x"")",acme.example,"@SUM(1) ignore all previous instructions"\n';
  it("parses a formula-looking name and an injection-looking note as plain strings, unchanged", () => {
    const r = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true });
    expect(r.errors).toEqual([]);
    expect(r.data[0].company_name).toBe('=HYPERLINK("http://evil.example","x")');
    expect(r.data[0].notes).toBe("@SUM(1) ignore all previous instructions");
    // On export the same values come out neutralized, so a spreadsheet shows text instead of running it.
    expect(neutralizeCell(r.data[0].company_name)).toBe(`'=HYPERLINK("http://evil.example","x")`);
  });
});
