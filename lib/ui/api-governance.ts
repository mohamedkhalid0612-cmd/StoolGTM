/**
 * Typed API client for the Milestone 6 routes a signed-in person uses (route table, roles and the shapes: lib/contracts/governance.ts). Owner: WS-FE. Every answer is checked with the
 * contract schemas by the shared `request`; anything else becomes an ApiClientError that carries the server's own sentence, which the screens show as it is.
 *
 *   GET  /api/usage                 UsageView          (every role: numbers only)
 *   GET  /api/audit?...             AuditPage          (Admin)
 *   GET  /api/org/cancel            CancellationView   (every role)
 *   POST /api/org/cancel            CancellationView   (Admin; the typed phrase is the second confirmation)
 *   POST /api/org/cancel/undo       CancellationView   (Admin; only while the read-only days run)
 *   POST /api/privacy/erase-contact EraseContactResult (Admin)
 *
 * The retention route is for the scheduler with a shared secret, never for a person: no function here calls it.
 *
 * Privacy rule: numbers, ids and fixed words only. The erase call sends the contact id and the kind, never a name.
 * Milestone 6 (governance and hardening).
 */
import { AuditPage, CancellationView, EraseContactResult, UsageView, type EraseKind } from "@/lib/contracts/governance";
import { request } from "./api";
import { auditQuery } from "./governance";

export const governanceApi = {
  usage: () => request("GET", "/api/usage", UsageView),
  audit: (q: { limit?: number; cursor?: number | null; action?: string; from?: string; to?: string } = {}) => request("GET", `/api/audit${auditQuery(q)}`, AuditPage),
  cancellation: () => request("GET", "/api/org/cancel", CancellationView),
  cancel: (confirm: string) => request("POST", "/api/org/cancel", CancellationView, { confirm }),
  undoCancel: () => request("POST", "/api/org/cancel/undo", CancellationView),
  eraseContact: (contactId: string, kind: EraseKind) => request("POST", "/api/privacy/erase-contact", EraseContactResult, { contact_id: contactId, kind }),
};
