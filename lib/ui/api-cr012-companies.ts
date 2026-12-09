/**
 * CR-012 API client additions for the Companies, Company and Holds pages (kept in its own file so the shared `lib/ui/api.ts`
 * stays untouched while other builders edit it).
 *
 *   getDashboardSummary()   GET /api/dashboard/summary   one call that gives the count of every status (decision 6); it replaces
 *                                                          the 15 `listCompanies({ status, page_size: 1 })` calls the status card made.
 *
 * Errors are the same `ApiClientError` the rest of the client throws, so a page handles them in one way.
 */
import { ApiError } from "@/lib/contracts/org";
import { DashboardSummary } from "@/lib/contracts/dashboard";
import { ApiClientError } from "./api";

/** `baseUrl` is only for tests that run in Node, where fetch needs an absolute URL; the browser uses the same origin. */
export async function getDashboardSummary(baseUrl = ""): Promise<DashboardSummary> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/dashboard/summary`, { method: "GET", credentials: "same-origin", headers: { Accept: "application/json" } });
  } catch {
    throw new ApiClientError(0, "NETWORK", "We could not reach the server. Check your connection and try again.");
  }
  if (res.ok) {
    const parsed = DashboardSummary.safeParse(await res.json().catch(() => undefined));
    if (!parsed.success) throw new ApiClientError(res.status, "INVALID_RESPONSE", "The server sent an unexpected response. Please try again.");
    return parsed.data;
  }
  const payload = ApiError.safeParse(await res.json().catch(() => undefined));
  if (payload.success) throw new ApiClientError(res.status, payload.data.error.code, payload.data.error.message, payload.data.error.fields ?? {});
  throw new ApiClientError(res.status, res.status >= 500 ? "INTERNAL" : "VALIDATION_FAILED", "Something went wrong. Please try again.");
}
