import { describe, expect, it } from "vitest";
import { ImportRowResult } from "@/lib/contracts/status";
import { IMPORT_SWATCH } from "./chart-palette";
import {
  LIST_PAGE_SIZE,
  NOT_A_CSV_MESSAGE,
  RESULT_ORDER,
  countsInWords,
  importStatusKind,
  isCsvFile,
  newestFirst,
  pageCount,
  pageSlice,
  resultParts,
  shortDate,
  sumCounts,
  valuesWord,
} from "./import-view";

const counts = { total: 22, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 4, on_hold: 2 };

describe("import results (Import choices P1, W2)", () => {
  it("lists the six results in the board's order, each with its swatch", () => {
    expect(RESULT_ORDER.map((r) => r.label)).toEqual(["Accepted", "Rejected", "Duplicate", "Suppressed", "Existing client", "On hold"]);
    expect(new Set(RESULT_ORDER.map((r) => r.result))).toEqual(new Set(ImportRowResult.options));
    const parts = resultParts(counts);
    expect(parts).toHaveLength(6);
    expect(parts[0]).toMatchObject({ label: "Accepted", count: 14, swatch: IMPORT_SWATCH.ACCEPTED });
    expect(parts.find((p) => p.label === "Suppressed")?.count).toBe(0); // zeros stay for "Show as table"
  });

  it("writes the non-zero counts in words, so colour is never needed", () => {
    expect(countsInWords(counts)).toBe("14 accepted, 1 rejected, 1 duplicate, 4 existing client, 2 on hold");
    expect(countsInWords({ ...counts, accepted: 0, rejected_invalid: 0, duplicate: 0, blocked_existing_client: 0, on_hold: 0 })).toBe("");
  });

  it("adds up the server's counts without inventing any", () => {
    const sum = sumCounts([{ counts }, { counts: { ...counts, total: 3, accepted: 3, rejected_invalid: 0, duplicate: 0, blocked_existing_client: 0, on_hold: 0 } }]);
    expect(sum).toMatchObject({ total: 25, accepted: 17, rejected_invalid: 1, blocked_existing_client: 4, on_hold: 2 });
    expect(sumCounts([]).total).toBe(0);
  });
});

describe("import status (Import choice S1)", () => {
  it("says Not finished for anything that is neither completed nor failed", () => {
    expect(importStatusKind("completed")).toBe("completed");
    expect(importStatusKind("failed")).toBe("failed");
    expect(importStatusKind("processing")).toBe("unfinished");
  });
});

describe("short dates (Import choice L1)", () => {
  const now = new Date(2026, 11, 3, 15, 0, 0);
  it("says Today with the time for the same day", () => {
    expect(shortDate(new Date(2026, 11, 3, 9, 10).toISOString(), now)).toBe("Today, 09:10");
  });
  it("leaves the year out for this year and adds it for other years", () => {
    expect(shortDate(new Date(2026, 10, 17, 12).toISOString(), now)).toBe("17 Nov");
    expect(shortDate(new Date(2025, 10, 17, 12).toISOString(), now)).toBe("17 Nov 2025");
  });
  it("gives nothing for a date it cannot read", () => {
    expect(shortDate("not a date", now)).toBe("");
  });
});

describe("list paging (Lists choice 13: 25 rows, newest first)", () => {
  const entries = Array.from({ length: 58 }, (_, i) => ({ id: String(i), added_at: new Date(Date.UTC(2026, 10, 1 + (i % 28), 9, i)).toISOString() }));

  it("sorts newest first, whatever the order they arrive in", () => {
    const sorted = newestFirst(entries);
    for (let i = 1; i < sorted.length; i++) expect(Date.parse(sorted[i - 1].added_at)).toBeGreaterThanOrEqual(Date.parse(sorted[i].added_at));
    expect(entries[0].id).toBe("0"); // the input is not changed
  });

  it("counts pages and slices them, a page past the end being the last page", () => {
    expect(LIST_PAGE_SIZE).toBe(25);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(25)).toBe(1);
    expect(pageCount(26)).toBe(2);
    expect(pageCount(58)).toBe(3);
    expect(pageSlice(entries, 1)).toHaveLength(25);
    expect(pageSlice(entries, 3)).toHaveLength(8);
    expect(pageSlice(entries, 9)).toEqual(pageSlice(entries, 3));
    expect(pageSlice(entries, 0)).toEqual(pageSlice(entries, 1));
  });

  it("uses the singular for one value", () => {
    expect(valuesWord(1)).toBe("value");
    expect(valuesWord(4)).toBe("values");
  });
});

describe("a file that is not a CSV (Import choice F2)", () => {
  it("accepts a .csv name or a text/csv type and refuses anything else", () => {
    expect(isCsvFile("leads.csv", "")).toBe(true);
    expect(isCsvFile("LEADS.CSV", "application/vnd.ms-excel")).toBe(true);
    expect(isCsvFile("export", "text/csv")).toBe(true);
    expect(isCsvFile("leads.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(false);
    expect(isCsvFile("leads.csv.zip", "application/zip")).toBe(false);
  });
  it("tells the person what to do, in the approved words", () => {
    expect(NOT_A_CSV_MESSAGE).toBe("This is not a CSV file. In your spreadsheet choose Save as, pick CSV, then choose the new file.");
  });
});
