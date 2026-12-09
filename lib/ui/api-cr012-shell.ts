/**
 * Typed API client for the CR-012 shell features: the notifications bell and company search (route table:
 * `lib/contracts/notifications.ts`, `lib/contracts/company.ts`). Owner: WS-FE (shell). Every response is validated with the
 * contract schemas by the shared `request` (lib/ui/api.ts), which also sends the user to sign-in on a 401.
 *
 *   shellApi.listNotifications()                 GET  /api/notifications?limit=50         every role, own organisation
 *   shellApi.markNotificationsRead(keys)         POST /api/notifications/read {keys}
 *   shellApi.markAllNotificationsRead(upTo?)     POST /api/notifications/read-all {up_to?}
 *   shellApi.searchCompanies(q)                  GET  /api/companies?q=&page_size=5       every role (no new route, kickoff decision 7)
 */
import {
  NotificationList,
  NotificationReadResult,
  NOTIFICATION_PAGE_MAX,
  type MarkAllNotificationsReadInput,
  type MarkNotificationsReadInput,
} from "@/lib/contracts/notifications";
import { CompanyList } from "@/lib/contracts/company";
import { companiesQuery, request } from "./api";
import { SEARCH_COMPANY_LIMIT } from "./shell-search";

/** Query string of GET /api/notifications. The bell shows the newest page only (the unread number covers the whole window). */
export function notificationsQuery(q: { limit?: number; unread_only?: boolean } = {}): string {
  const p = new URLSearchParams();
  p.set("limit", String(Math.min(q.limit ?? NOTIFICATION_PAGE_MAX, NOTIFICATION_PAGE_MAX)));
  if (q.unread_only) p.set("unread_only", "true");
  return `?${p.toString()}`;
}

export const shellApi = {
  listNotifications: (query: { limit?: number; unread_only?: boolean } = {}) => request("GET", `/api/notifications${notificationsQuery(query)}`, NotificationList),
  /** Marks these events read for the signed-in person. An unknown key (or another organisation's) is a 404. */
  markNotificationsRead: (keys: string[]) => request("POST", "/api/notifications/read", NotificationReadResult, { keys } satisfies MarkNotificationsReadInput),
  /** Marks everything up to `upTo` read (the server never goes past its own clock). Leave `upTo` out to use the server clock. */
  markAllNotificationsRead: (upTo?: string) =>
    request("POST", "/api/notifications/read-all", NotificationReadResult, (upTo ? { up_to: upTo } : {}) satisfies MarkAllNotificationsReadInput),
  /** Up to five companies whose name or website address contains `q` (newest first, as the list returns them). */
  searchCompanies: async (q: string) => (await request("GET", `/api/companies${companiesQuery({ q, page_size: SEARCH_COMPANY_LIMIT })}`, CompanyList)).companies,
};
