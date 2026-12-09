/**
 * CR-012 API client methods for Home (route table: lib/contracts/dashboard.ts and lib/contracts/insights.ts). Owner: WS-FE (Home).
 * Same rules as lib/ui/api.ts: every response is validated with the contract schemas, anything else becomes an ApiClientError.
 * A separate file so the other CR-012 branches do not collide on api.ts; `request` is the same function (exported there).
 *
 *   apiCr012.getDashboardSummary()        GET  /api/dashboard/summary                     today's counts, one call (replaces the per-status counts)
 *   apiCr012.getDashboardActivity(query)  GET  /api/dashboard/activity?from=&to=&…        buckets, totals and the change against the earlier period
 *   apiCr012.getInsightsUsage()           GET  /api/insights/ask                          questions used in the last 24 hours (before the first question)
 *   apiCr012.askInsights(input)           POST /api/insights/ask                          200 an answer, or 202 when the development queue is working
 *   apiCr012.getInsightsTask(taskId)      GET  /api/insights/ask/[taskId]                 development queue only
 */
import { z } from "zod";
import { ActivityResponse, DashboardSummary, type ActivityCompare, type ActivityGroup } from "@/lib/contracts/dashboard";
import { AskInsightPending, InsightAnswer, InsightTaskStatus, InsightUsage, type AskInsightInput } from "@/lib/contracts/insights";
import { request } from "./api";

export interface ActivityRequest {
  from: string;
  to: string;
  group: ActivityGroup;
  compare: ActivityCompare;
  /** The viewer's time zone, for example "Europe/London". */
  tz: string;
}

/** The query string of GET /api/dashboard/activity. */
export function activityQuery(q: ActivityRequest): string {
  const p = new URLSearchParams({ from: q.from, to: q.to, group: q.group, compare: q.compare, tz: q.tz });
  return `?${p.toString()}`;
}

/** POST /api/insights/ask answers 200 with the answer or 202 with a pending task (development queue). */
export const AskInsightResponse = z.union([InsightAnswer, AskInsightPending]);
export type AskInsightResponse = z.infer<typeof AskInsightResponse>;

export const apiCr012 = {
  getDashboardSummary: () => request("GET", "/api/dashboard/summary", DashboardSummary),
  getDashboardActivity: (query: ActivityRequest) => request("GET", `/api/dashboard/activity${activityQuery(query)}`, ActivityResponse),
  getInsightsUsage: () => request("GET", "/api/insights/ask", InsightUsage),
  /** No confirm step (Home choice Q1): the server counts the question when it is sent. The question text is never stored. */
  askInsights: (input: AskInsightInput) => request("POST", "/api/insights/ask", AskInsightResponse, input),
  getInsightsTask: (taskId: string) => request("GET", `/api/insights/ask/${encodeURIComponent(taskId)}`, InsightTaskStatus),
};
