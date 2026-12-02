import type { ReachabilityEstimator } from "../research/discovery/contact";

/**
 * CR-009: the Laya model as a labelled "can this company be reached" estimate. Off unless LAYA_PROVIDER=http and LAYA_URL points at the local service
 * (scripts/laya-service.py, 127.0.0.1 only). The text sent is homepage text with emails and phone numbers already removed. A failure or a timeout is
 * "no estimate" (null), never a pass or a fail.
 */
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

export function layaEstimatorFromEnv(env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch): ReachabilityEstimator | undefined {
  if ((env.LAYA_PROVIDER ?? "").trim().toLowerCase() !== "http") return undefined;
  const url = (env.LAYA_URL ?? "").trim().replace(/\/+$/, "");
  if (!LOCAL.test(url)) return undefined; // only a service on this machine, until a hosted one is approved
  return {
    async estimate(text: string): Promise<number | null> {
      try {
        const res = await doFetch(`${url}/estimate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(8000) });
        if (!res.ok) return null;
        const p = ((await res.json()) as { probability?: unknown }).probability;
        return typeof p === "number" && p >= 0 && p <= 1 ? p : null;
      } catch {
        return null;
      }
    },
  };
}
