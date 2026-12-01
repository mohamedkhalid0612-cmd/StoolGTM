import { describe, expect, it } from "vitest";
import { SIZE_VALUES, maxAfterMinChange, maxOptions, minOptions } from "./size";

const values = (o: { value: string }[]) => o.map((x) => Number(x.value));

describe("size dropdown options", () => {
  it("uses the one list, with thousands separators in the labels", () => {
    expect(values(minOptions(""))).toEqual([...SIZE_VALUES]);
    expect(minOptions("").find((o) => o.value === "1000")?.label).toBe("1,000");
  });
  it("adds a saved value that is not in the list, in order, and ignores nonsense", () => {
    expect(values(minOptions("85"))).toContain(85);
    expect(values(minOptions("85"))).toEqual([...SIZE_VALUES, 85].sort((a, b) => a - b));
    expect(values(minOptions("abc"))).toEqual([...SIZE_VALUES]);
    expect(values(minOptions("0"))).toEqual([...SIZE_VALUES]);
  });
  it("the maximum offers only values at or above the minimum", () => {
    expect(values(maxOptions("100", ""))[0]).toBe(100);
    expect(values(maxOptions("100", "")).every((n) => n >= 100)).toBe(true);
    expect(values(maxOptions("", ""))).toEqual([...SIZE_VALUES]);
    expect(values(maxOptions("60", "85"))).toEqual([85, 100, 200, 500, 1000, 5000, 10000, 50000]);
  });
  it("a maximum below a newly chosen minimum is cleared", () => {
    expect(maxAfterMinChange("200", "50")).toBe("");
    expect(maxAfterMinChange("20", "50")).toBe("50");
    expect(maxAfterMinChange("20", "")).toBe("");
  });
});
