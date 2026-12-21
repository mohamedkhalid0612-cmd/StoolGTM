import { afterEach, describe, expect, it, vi } from "vitest";
import { scoreShortlist, type LyaCandidate } from "./lya-gtm-client";

const context = {
  criteria: { countries: ["IN"], industries: ["software"], employees_min: 5, employees_max: 50, freshness_months: 12, niche: null },
  profile: { offering: [{ text: "x" }], pain_points: [{ text: "y" }], decision_roles: [{ text: "CEO" }] },
} as never;

const candidate: LyaCandidate = {
  id: "c1", country: "IN", quote: "A small software company.", name: "Acme", domain: "acme.test",
  fit: [], matched_count: 1, checked_count: 3,
};

function mockFetch(): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => new Response(JSON.stringify({ model: "LYA-GTM-v1", scores: [0.42] }), { status: 200 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("LYA-GTM client address and password", () => {
  it("calls this computer without a password by default", async () => {
    vi.stubEnv("LYA_GTM_URL", "");
    vi.stubEnv("LYA_GTM_TOKEN", "");
    const fetchMock = mockFetch();
    expect(await scoreShortlist(context, [candidate])).toEqual([0.42]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8766/qualify");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("uses LYA_GTM_URL (a trailing slash is ignored) and sends the shared password", async () => {
    vi.stubEnv("LYA_GTM_URL", "https://example-tunnel.test/");
    vi.stubEnv("LYA_GTM_TOKEN", "shared-secret-for-test");
    const fetchMock = mockFetch();
    expect(await scoreShortlist(context, [candidate])).toEqual([0.42]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example-tunnel.test/qualify");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer shared-secret-for-test");
  });

  it("leaves candidates unscored when the service refuses or is not reachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    expect(await scoreShortlist(context, [candidate])).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await scoreShortlist(context, [candidate])).toEqual([]);
  });
});
