import { describe, expect, it } from "vitest";
import { EMPTY_ICP_FORM, formFieldFor, icpRules, icpToForm, normaliseCountry, validateIcpForm, type IcpFormValues } from "./icp";

const valid: IcpFormValues = {
  industries: ["Logistics"],
  countries: ["GB"],
  employeesMin: "20",
  employeesMax: "500",
  signals: ["expansion"],
  exclusions: [],
  freshnessMonths: "12",
};

describe("ICP form validation (FR-ICP-1, T-M1-05)", () => {
  it("accepts a complete form and returns the contract shape", () => {
    const r = validateIcpForm(valid);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.input).toEqual({
        industries: ["Logistics"],
        countries: ["GB"],
        employees_min: 20,
        employees_max: 500,
        signals: ["expansion"],
        exclusions: [],
        freshness_months: 12,
      });
    }
  });

  it("starts with the 12 month freshness default", () => {
    expect(EMPTY_ICP_FORM.freshnessMonths).toBe("12");
  });

  it("gives a field-level message for every missing field and saves nothing", () => {
    const r = validateIcpForm(EMPTY_ICP_FORM);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.industries).toBe("Add at least one industry");
      expect(r.errors.countries).toBe("Add at least one country");
      expect(r.errors.employeesMin).toBeUndefined(); // CR-005: the size range is optional
      expect(r.errors.employeesMax).toBeUndefined();
      expect(r.errors.freshnessMonths).toBeUndefined();
    }
  });

  it("the size range is optional: both blank is valid and the ICP has no size rule (CR-005)", () => {
    const r = validateIcpForm({ ...valid, employeesMin: "", employeesMax: "" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.input.employees_min).toBeUndefined();
      expect(r.input.employees_max).toBeUndefined();
    }
  });

  it("only one of minimum and maximum is an error on the missing one", () => {
    const a = validateIcpForm({ ...valid, employeesMin: "", employeesMax: "500" });
    expect(!a.ok && a.errors.employeesMin).toBe("Enter the minimum too, or clear the maximum");
    const b = validateIcpForm({ ...valid, employeesMin: "20", employeesMax: "" });
    expect(!b.ok && b.errors.employeesMax).toBe("Enter the maximum too, or clear the minimum");
  });

  it("rejects a minimum above the maximum on the minimum field", () => {
    const r = validateIcpForm({ ...valid, employeesMin: "600", employeesMax: "500" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.employeesMin).toBe("Minimum employees must not exceed maximum");
  });

  it.each(["abc", "0", "-5", "12.5", "1e3"])("rejects %s as an employee count", (bad) => {
    const r = validateIcpForm({ ...valid, employeesMin: bad });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.employeesMin).toBe("Use a whole number of 1 or more");
  });

  it("limits freshness to 1 to 60 months", () => {
    for (const bad of ["0", "61", "x"]) {
      const r = validateIcpForm({ ...valid, freshnessMonths: bad });
      expect(r.ok, `freshness ${bad}`).toBe(false);
      if (!r.ok) expect(r.errors.freshnessMonths).toBe("Use a whole number of months, 1 to 60");
    }
    expect(validateIcpForm({ ...valid, freshnessMonths: "60" }).ok).toBe(true);
  });

  it("does not require signals or exclusions", () => {
    expect(validateIcpForm({ ...valid, signals: [], exclusions: [] }).ok).toBe(true);
  });

  it("round-trips a saved version back into the form", () => {
    const r = validateIcpForm(valid);
    if (!r.ok) throw new Error("expected valid");
    expect(icpToForm(r.input)).toEqual(valid);
  });
});

describe("country codes", () => {
  it("normalises to upper case and rejects anything but two letters", () => {
    expect(normaliseCountry(" gb ")).toBe("GB");
    for (const bad of ["", "G", "GBR", "G1", "1 2"]) expect(normaliseCountry(bad)).toBeNull();
  });
});

describe("ICP rules preview (FR-ICP-2)", () => {
  it("maps each criterion to one scoring criterion id", () => {
    const r = validateIcpForm({ ...valid, signals: ["hiring", "expansion"] });
    if (!r.ok) throw new Error("expected valid");
    expect(icpRules(r.input).map((x) => x.criterionId)).toEqual(["C1_industry", "C2_size", "C3_expansion", "C4_hiring"]);
    expect(icpRules(r.input)[1]?.rule).toBe("Employees between 20 and 500");
  });

  it("only scores signals the admin selected", () => {
    const r = validateIcpForm({ ...valid, signals: [] });
    if (!r.ok) throw new Error("expected valid");
    expect(icpRules(r.input).map((x) => x.criterionId)).toEqual(["C1_industry", "C2_size"]);
  });
});

describe("server field names", () => {
  it("maps contract field names to form fields", () => {
    expect(formFieldFor("employees_min")).toBe("employeesMin");
    expect(formFieldFor("freshness_months")).toBe("freshnessMonths");
    expect(formFieldFor("unknown")).toBeNull();
  });
});
