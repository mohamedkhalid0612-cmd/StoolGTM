/**
 * Mock ICP generator for offline tests and for `AI_PROVIDER=mock` development (CR-003, CR-005).
 * It answers only for the fixture site BrightPath (fixture text, `.example` domain); any other site gets an empty
 * answer, which the verifier turns into NOT_ENOUGH_INFO. It is never used unless AI_PROVIDER=mock is set on purpose.
 * The answer has the CR-005 shape: every STATED candidate with an exact quote; code verifies and narrows.
 */
import type { IcpGenerator, IcpPromptInput } from "./icp";

const BRIGHTPATH_PROPOSAL = (base: string) => ({
  summary: "BrightPath is a digital marketing agency that helps growing logistics and retail companies in the UK and Ireland.",
  industries: [
    { name: "Logistics", snippet: "We help growing logistics and retail companies win more customers online.", source_url: `${base}/` },
    { name: "Retail", snippet: "We help growing logistics and retail companies win more customers online.", source_url: `${base}/` },
    { name: "Freight firms", snippet: "Our clients include regional freight firms and online retailers.", source_url: `${base}/clients` },
    { name: "Online retailers", snippet: "Our clients include regional freight firms and online retailers.", source_url: `${base}/clients` },
  ],
  countries: [
    { code: "GB", snippet: "serving companies across the UK and Ireland", source_url: `${base}/about` },
    { code: "IE", snippet: "serving companies across the UK and Ireland", source_url: `${base}/about` },
  ],
  employees: { min: 20, max: 250, snippet: "small and mid-sized businesses with 20 to 250 employees", source_url: `${base}/services` },
  signals: [{ signal: "expansion", snippet: "We help growing logistics and retail companies win more customers online.", source_url: `${base}/` }],
  exclusions: [
    { text: "Gambling", snippet: "We do not work with gambling or tobacco companies.", source_url: `${base}/clients` },
    { text: "Tobacco", snippet: "We do not work with gambling or tobacco companies.", source_url: `${base}/clients` },
  ],
  injection_suspected: false,
});

const EMPTY = {
  summary: "",
  industries: [] as unknown[],
  countries: [] as unknown[],
  employees: null,
  signals: [] as unknown[],
  exclusions: [] as unknown[],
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
