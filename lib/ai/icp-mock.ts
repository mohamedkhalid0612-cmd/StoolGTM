/**
 * Mock ICP generator for offline tests and for `AI_PROVIDER=mock` development (CR-003).
 * It answers only for the fixture site BrightPath (fixture text, `.example` domain); any other site gets an empty
 * answer, which the verifier turns into NOT_ENOUGH_INFO. It is never used unless AI_PROVIDER=mock is set on purpose.
 */
import type { IcpGenerator, IcpPromptInput } from "./icp";

const BRIGHTPATH_PROPOSAL = (base: string) => ({
  summary: "BrightPath is a digital marketing agency that helps small and mid-sized logistics and retail companies in the UK and Ireland.",
  industries: ["Logistics", "Retail"],
  countries: ["GB", "IE"],
  employees_min: 20,
  employees_max: 250,
  signals: ["expansion"],
  exclusions: ["Gambling", "Tobacco"],
  evidence: [
    { field: "industries", basis: "stated", snippet: "We help growing logistics and retail companies win more customers online.", source_url: `${base}/` },
    { field: "countries", basis: "stated", snippet: "serving companies across the UK and Ireland", source_url: `${base}/about` },
    { field: "employees", basis: "stated", snippet: "small and mid-sized businesses with 20 to 250 employees", source_url: `${base}/services` },
    { field: "signals", basis: "inferred", note: "Growing companies need more marketing, so expansion is a good sign." },
    { field: "exclusions", basis: "stated", snippet: "We do not work with gambling or tobacco companies.", source_url: `${base}/clients` },
  ],
  injection_suspected: false,
});

const EMPTY = {
  summary: "",
  industries: [] as string[],
  countries: [] as string[],
  employees_min: 1,
  employees_max: 1,
  signals: [] as string[],
  exclusions: [] as string[],
  evidence: [] as unknown[],
  injection_suspected: false,
};

export interface MockIcpGenerator extends IcpGenerator {
  calls: IcpPromptInput[];
}

export function createMockIcpGenerator(): MockIcpGenerator {
  const calls: IcpPromptInput[] = [];
  return {
    calls,
    async propose(input) {
      calls.push(input);
      return input.siteDomain === "brightpath.example" ? BRIGHTPATH_PROPOSAL("https://brightpath.example") : EMPTY;
    },
  };
}
