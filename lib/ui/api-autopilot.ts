/**
 * Typed API client for the CR-018 Autopilot routes that a signed-in person uses (route table, roles and the fixed sentences: lib/contracts/autopilot.ts; design in
 * project-docs/cr018-kickoff.md). Owner: WS-FE. Every answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError that
 * carries the server's own sentence, which the screens show as it is.
 *
 *   GET  /api/autopilot/settings    AutopilotSettingsView   (every role)
 *   PUT  /api/autopilot/settings    AutopilotSettingsView   (Admin; turning it ON needs the typed phrase in `confirmation`)
 *   POST /api/autopilot/control     AutopilotSettingsView   (Admin: pause, resume; resume is refused while Autopilot is off)
 *   GET  /api/autopilot/status      AutopilotStatus         (every role: numbers only)
 *   GET  /api/autopilot/held        AutopilotHeldList       (Reviewer or Admin; a Researcher gets 403: companies are named)
 *   GET  /api/autopilot/summary     AutopilotDaySummary     (every role: numbers only)
 *
 * The tick route (`/api/autopilot/tick`) is not here: it is for the scheduler with a shared secret, never for a person, and a screen never calls it. This client talks to our own
 * server only; it never talks to LinkedIn and has no function that does.
 */
import { AutopilotDaySummary, AutopilotHeldList, AutopilotSettingsView, AutopilotStatus, type AutopilotControlInput, type AutopilotSettingsInput } from "@/lib/contracts/autopilot";
import { request } from "./api";

const enc = encodeURIComponent;

export const autopilotApi = {
  /** Every role reads the settings. An organization that never saved any gets the defaults, with Autopilot off. */
  getSettings: () => request("GET", "/api/autopilot/settings", AutopilotSettingsView),
  /** Admin. Every number is checked against its ceiling again by the server. Turning Autopilot on needs `confirmation` to be the contract's phrase exactly. */
  saveSettings: (input: AutopilotSettingsInput) => request("PUT", "/api/autopilot/settings", AutopilotSettingsView, input),
  /** Admin. PAUSE stops new work at once; RESUME is refused with a 409 while Autopilot is off. */
  control: (action: AutopilotControlInput["action"]) => request("POST", "/api/autopilot/control", AutopilotSettingsView, { action }),
  /** Every role. The state, today's numbers, the companies waiting for a contact and the number of held drafts. Numbers only. */
  status: () => request("GET", "/api/autopilot/status", AutopilotStatus),
  /** Reviewer or Admin. One page of the drafts the automatic check held, newest first. `cursor` is the previous answer's `next_cursor`. */
  held: (q: { limit?: number; cursor?: string | null } = {}) => {
    const p = new URLSearchParams();
    if (q.limit !== undefined) p.set("limit", String(q.limit));
    if (q.cursor) p.set("cursor", q.cursor);
    const s = p.toString();
    return request("GET", `/api/autopilot/held${s ? `?${s}` : ""}`, AutopilotHeldList);
  },
  /** Every role. One day's numbers (default: today in the settings time zone). `day` is `YYYY-MM-DD`. */
  summary: (day?: string) => request("GET", `/api/autopilot/summary${day ? `?day=${enc(day)}` : ""}`, AutopilotDaySummary),
};
