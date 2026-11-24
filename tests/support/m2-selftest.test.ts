/**
 * Offline self-test for the M2 test helpers and fixtures (WS-QA). No network, no credentials. Always runs.
 * Test IDs: QA-SELF-04 (CSV builders), QA-SELF-05 (M2 fixtures), QA-SELF-06 (row helpers).
 */
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "../../lib/contracts/import";
import {
  AC03_COUNTS,
  AC03_EXPECTED,
  MALFORMED_EXPECTED,
  SYNTHETIC_RECORD_IDS,
  formulaInjectionCsv,
  malformedRowsCsv,
  quotedFieldsCsv,
  syntheticLeads,
  syntheticLeadsCsv,
} from "../fixtures";
import { BOM, CSV_HEADER_NAME_FIRST, FORMULA_LEADERS, byteLength, countDataRows, csv1000, csv1001, csvCell, csvOver5Mb, generatedRows, toCsv, withBom } from "./csv";
import { BLOCKED_M3_M5, NO_SUCH_ID, detailsMention, resultsByRow, rowAt, rowOfRecord } from "./m2";
import type { ImportDetail } from "../../lib/contracts/company";

const parse = (csv: string) => Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ""), { header: true, skipEmptyLines: true });

describe("QA-SELF-04 CSV builders", () => {
  it("quotes cells with commas, quotes, line breaks and edge spaces; leaves plain cells alone", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("one\ntwo")).toBe('"one\ntwo"');
    expect(csvCell(" padded")).toBe('" padded"');
  });

  it("toCsv output survives a real CSV parser (round trip), including awkward cells", () => {
    const rows = [{ company_name: 'Smith, "Jones"\nand Co', domain: "x.example", country: "GB" }];
    const parsed = parse(toCsv(rows, ["company_name", "domain", "country"]));
    expect(parsed.errors).toEqual([]);
    expect(parsed.data[0].company_name).toBe('Smith, "Jones"\nand Co');
  });

  it("BOM helper adds the BOM once and encodes it as EF BB BF", () => {
    const csv = withBom("a,b\n1,2\n");
    expect(csv.startsWith(BOM)).toBe(true);
    expect(withBom(csv)).toBe(csv);
    expect([...new TextEncoder().encode(csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("countDataRows ignores the header, quoted line breaks, a trailing newline and the BOM", () => {
    expect(countDataRows("a,b\n1,2\n3,4\n")).toBe(2);
    expect(countDataRows('a,b\n"x\ny",2\n')).toBe(1);
    expect(countDataRows(withBom("a,b\r\n1,2\r\n"))).toBe(1);
    expect(countDataRows("a,b\n")).toBe(0);
  });

  it("generated files: exactly 1,000 and 1,001 rows, unique domains, valid per the limits", () => {
    expect(countDataRows(csv1000())).toBe(IMPORT_MAX_ROWS);
    expect(countDataRows(csv1001())).toBe(IMPORT_MAX_ROWS + 1);
    expect(byteLength(csv1000())).toBeLessThan(IMPORT_MAX_BYTES);
    const domains = generatedRows(1001).map((r) => r.domain);
    expect(new Set(domains).size).toBe(1001);
    expect(parse(csv1000()).data).toHaveLength(1000);
  });

  it("the over-5 MB file is over the limit by bytes, and has fewer rows than the row limit", () => {
    const csv = csvOver5Mb();
    expect(byteLength(csv)).toBeGreaterThan(IMPORT_MAX_BYTES);
    expect(countDataRows(csv)).toBeLessThanOrEqual(IMPORT_MAX_ROWS);
  });

  it("the BOM-safe header variant puts a required column first", () => {
    expect(CSV_HEADER_NAME_FIRST[0]).toBe("company_name");
    expect(toCsv(generatedRows(1), CSV_HEADER_NAME_FIRST).startsWith("company_name,")).toBe(true);
  });
});

describe("QA-SELF-05 M2 fixtures", () => {
  it("the S01..S17 file has 17 rows in record order and the AC03 expectations add up", () => {
    expect(countDataRows(syntheticLeadsCsv())).toBe(17);
    expect(syntheticLeads().map((r) => r.record_id)).toEqual([...SYNTHETIC_RECORD_IDS]);
    const grouped = Object.values(AC03_EXPECTED).reduce((n, ids) => n + ids.length, 0);
    expect(grouped).toBe(AC03_COUNTS.total);
    expect(AC03_COUNTS.accepted + AC03_COUNTS.rejected_invalid + AC03_COUNTS.duplicate + AC03_COUNTS.suppressed + AC03_COUNTS.blocked_existing_client + AC03_COUNTS.on_hold).toBe(17);
  });

  it("quoted-fields.csv: 3 data rows; commas, doubled quotes and a line break stay inside their cells", () => {
    const parsed = parse(quotedFieldsCsv());
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toHaveLength(3);
    expect(countDataRows(quotedFieldsCsv())).toBe(3);
    expect(parsed.data[0].company_name).toBe("Smith, Jones & Co Ltd");
    expect(parsed.data[0].notes).toMatch(/Line one\r?\nline two, with a comma/);
    expect(parsed.data[1].company_name).toBe('Quote "Q" Traders Ltd');
  });

  it("malformed-rows.csv: 9 lines, the expected good and bad rows, and an unbalanced quote at the end", () => {
    const lines = malformedRowsCsv().trim().split("\n");
    expect(lines).toHaveLength(10); // header + 9
    expect(lines[9].startsWith('"')).toBe(true);
    expect((lines[9].match(/"/g) ?? []).length % 2).toBe(1);
    const all = [...MALFORMED_EXPECTED.accepted, ...MALFORMED_EXPECTED.rejected_invalid].sort((a, b) => a - b);
    expect(all).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const n of MALFORMED_EXPECTED.accepted) expect(MALFORMED_EXPECTED.acceptedNames.some((name) => lines[n].startsWith(name))).toBe(true);
  });

  it("formula-injection.csv: one row per leader (= + - @) in the name and notes columns", () => {
    const parsed = parse(formulaInjectionCsv());
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toHaveLength(4);
    FORMULA_LEADERS.forEach((lead, i) => {
      expect(parsed.data[i].company_name.startsWith(lead)).toBe(true);
      expect(parsed.data[i].notes.startsWith(lead)).toBe(true);
    });
  });

  it("all fixture domains use reserved TLDs only", () => {
    const text = [syntheticLeadsCsv(), quotedFieldsCsv(), malformedRowsCsv(), formulaInjectionCsv(), csv1001()].join("\n");
    const hosts = text.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|uk|de)\b/gi) ?? [];
    expect(hosts).toEqual([]);
  });
});

describe("QA-SELF-06 row helpers", () => {
  const detail = {
    id: "i1",
    file_name: "f.csv",
    status: "completed",
    counts: { total: 3, accepted: 1, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 0 },
    attested_at: "2026-11-24T10:00:00+00:00",
    created_at: "2026-11-24T10:00:00+00:00",
    rows: [
      { row_number: 1, result: "ACCEPTED", flags: [] },
      { row_number: 2, result: "REJECTED_INVALID", reason: "domain missing", flags: [] },
      { row_number: 3, result: "DUPLICATE", flags: [] },
    ],
  } as ImportDetail;

  it("rowAt finds a row by its 1-based data row number and fails loudly when missing", () => {
    expect(rowAt(detail, 2).reason).toBe("domain missing");
    expect(() => rowAt(detail, 9)).toThrow(/no row 9/);
  });

  it("rowOfRecord maps S01.. to row numbers by file order", () => {
    expect(rowOfRecord(detail, "S03").result).toBe("DUPLICATE");
    expect(() => rowOfRecord(detail, "S09")).toThrow();
  });

  it("resultsByRow groups row numbers by result", () => {
    expect(resultsByRow(detail)).toEqual({ ACCEPTED: [1], REJECTED_INVALID: [2], DUPLICATE: [3] });
  });

  it("detailsMention finds counts however the route shapes the JSON", () => {
    expect(detailsMention({ counts: { accepted: 11, total: 17 } }, "accepted", 11)).toBe(true);
    expect(detailsMention({ accepted: 11 }, "accepted", 1)).toBe(false);
    expect(detailsMention(null, "accepted", 11)).toBe(false);
  });

  it("constants: the BLOCKED reason is the agreed text and the missing id is a UUID shape", () => {
    expect(BLOCKED_M3_M5).toBe("BLOCKED: needs M3 or M5");
    expect(NO_SUCH_ID).toMatch(/^[0-9a-f-]{36}$/);
  });
});
