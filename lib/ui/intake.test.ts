import { describe, expect, it } from "vitest";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "@/lib/contracts/import";
import { formatBytes, inspectCsv, parseListValues } from "./intake";
import { EMPTY_MANUAL_FORM, validateManual } from "./manual-entry";

const HEADER = "company_name,domain,country,source_of_record,collected_on";
const row = (i: number) => `Company ${i},c${i}.example,GB,Trade show,2026-11-01`;

describe("inspectCsv (limits shown before sending, FR-IMP-6)", () => {
  it("counts rows and accepts a valid file", () => {
    const r = inspectCsv([HEADER, row(1), row(2)].join("\n"));
    expect(r.rows).toBe(2);
    expect(r.problems).toEqual([]);
  });

  it("accepts exactly 1,000 rows and refuses 1,001", () => {
    const make = (n: number) => [HEADER, ...Array.from({ length: n }, (_, i) => row(i))].join("\n");
    expect(inspectCsv(make(IMPORT_MAX_ROWS)).problems).toEqual([]);
    const over = inspectCsv(make(IMPORT_MAX_ROWS + 1));
    expect(over.problems.join(" ")).toContain("more than 1,000 rows");
  });

  it("refuses a file over 5 MB using the byte size", () => {
    const r = inspectCsv(`${HEADER}\n${row(1)}`, IMPORT_MAX_BYTES + 1);
    expect(r.problems.join(" ")).toContain("The limit is 5.0 MB");
  });

  it("names missing required columns, ignoring a UTF-8 BOM and header case", () => {
    expect(inspectCsv("﻿Company_Name,Domain,Country,Source_Of_Record,Collected_On\nA,a.example,GB,x,2026-11-01").problems).toEqual([]);
    const r = inspectCsv("company_name,domain\nA,a.example");
    expect(r.missingColumns).toEqual(["country", "source_of_record", "collected_on"]);
    expect(r.problems[0]).toContain("country, source_of_record, collected_on");
  });

  it("handles quoted commas and skips blank lines", () => {
    const r = inspectCsv([HEADER, '"Smith, Jones & Co",sj.example,GB,"List, one",2026-11-01', "", ",,,,"].join("\n"));
    expect(r.rows).toBe(1);
  });

  it("reports an empty file and a header-only file", () => {
    expect(inspectCsv("").problems).toEqual(["The file is empty."]);
    expect(inspectCsv(HEADER).problems.join(" ")).toContain("no companies");
  });
});

describe("helpers", () => {
  it("formats sizes in plain units", () => {
    expect(formatBytes(512)).toBe("512 bytes");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("parses list values one per line, dropping blanks and repeats", () => {
    expect(parseListValues("a.example\n\nB.example, a.example\r\nc.example;")).toEqual(["a.example", "B.example", "c.example"]);
  });
});

describe("manual entry validation (same rules as one CSV row, attestation required)", () => {
  const valid = { ...EMPTY_MANUAL_FORM, company_name: "Harbor Supply", domain: "harborsupply.example", country: "gb", source_of_record: "Trade show", collected_on: "2026-11-01" };

  it("builds the API input with an upper-case country and no empty optionals", () => {
    const r = validateManual(valid, true);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.input.country).toBe("GB");
      expect(r.input.attested).toBe(true);
      expect(r.input.employees).toBeUndefined();
      expect(r.input.notes).toBeUndefined();
    }
  });

  it("requires the attestation", () => {
    const r = validateManual(valid, false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.attested).toContain("Tick the box");
  });

  it("explains each problem in plain English", () => {
    const r = validateManual({ ...EMPTY_MANUAL_FORM, country: "GBR", collected_on: "01/11/2026", employees: "-3" }, true);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.company_name).toBe("Enter the company name");
      expect(r.errors.domain).toContain("website domain");
      expect(r.errors.country).toContain("2-letter");
      // Import choice Y2: no format in the message (the date box shows its own); the CSV rule keeps YYYY-MM-DD.
      expect(r.errors.collected_on).toBe("Enter the date you collected it");
      expect(r.errors.employees).toContain("whole number");
    }
  });
});
