/**
 * Typed API client for the CR-016 LinkedIn companion routes that a signed-in person uses (route table, roles and the fixed sentences: lib/contracts/linkedin.ts; design in
 * project-docs/cr016-kickoff.md). Owner: WS-FE. Every answer is validated with the contract schemas through the shared `request`; anything else becomes an ApiClientError
 * that carries the server's own sentence, which the screens show as it is.
 *
 *   GET    /api/linkedin/settings                     LinkedinSettingsView  (every role)
 *   PUT    /api/linkedin/settings                     LinkedinSettingsView  (Admin)
 *   POST   /api/linkedin/control                      LinkedinSettingsView  (Admin: pause, resume, kill switch, clear the kill switch)
 *   POST   /api/linkedin/devices/pairing              PairingCreated        (Admin: a one-time code, 10 minutes)
 *   GET    /api/linkedin/devices                      DeviceList            (Admin)
 *   DELETE /api/linkedin/devices/[id]                 DeviceView            (Admin: removes the device at once)
 *   GET    /api/companies/[id]/contacts               ContactList           (Reviewer or Admin; a Researcher gets 403)
 *   POST   /api/companies/[id]/contacts               ContactView           (Reviewer or Admin)
 *   PATCH  /api/linkedin/contacts/[id]                ContactView           (Reviewer or Admin)
 *   DELETE /api/linkedin/contacts/[id]                { removed: true }     (Reviewer or Admin)
 *   PUT    /api/linkedin/contacts/[id]/connection     ContactView           (Reviewer or Admin: a person corrects the state)
 *   POST   /api/linkedin/tasks                        TaskView              (Reviewer or Admin: one connection request, one approved message, one people search (CR-018) or one reading of replies (CR-018))
 *   GET    /api/linkedin/tasks?state=                 TaskList              (Reviewer or Admin)
 *   POST   /api/linkedin/tasks/[id]/cancel            TaskView              (Reviewer or Admin: only while queued or waiting)
 *   GET    /api/linkedin/usage                        LinkedinUsage         (every role: numbers only)
 *
 * The routes the companion program itself calls (`/api/companion/*`, a device token) are not here: a screen never uses one. This client talks to our own server only; it never
 * talks to LinkedIn and has no function that does.
 */
import { z } from "zod";
import {
  ContactList,
  ContactView,
  DeviceList,
  DeviceView,
  LinkedinSettingsView,
  LinkedinUsage,
  PairingCreated,
  TaskList,
  TaskView,
  type ContactInput,
  type ContactPatch,
  type LinkedinControlInput,
  type LinkedinSettingsInput,
  type SetConnectionInput,
} from "@/lib/contracts/linkedin";
import type { OUTREACH_FOLLOW_UP_QUICK_PICKS } from "@/lib/contracts/outreach";
import { request } from "./api";

const enc = encodeURIComponent;

const Removed = z.object({ removed: z.literal(true) });

export type FollowUpDays = (typeof OUTREACH_FOLLOW_UP_QUICK_PICKS)[number] | null;

export const linkedinApi = {
  /** Every role reads the settings. A company that never saved any gets the defaults, with the feature off. */
  getSettings: () => request("GET", "/api/linkedin/settings", LinkedinSettingsView),
  /** Admin. The server checks every number against its ceiling again and refuses a bad one with a plain sentence. */
  saveSettings: (input: LinkedinSettingsInput) => request("PUT", "/api/linkedin/settings", LinkedinSettingsView, input),
  /** Admin. PAUSE, RESUME, KILL (stops everything and cancels queued and waiting tasks) and CLEAR_KILL. */
  control: (action: LinkedinControlInput["action"]) => request("POST", "/api/linkedin/control", LinkedinSettingsView, { action }),

  /** Admin. The one-time code is in this answer and nowhere else: a later call never returns it. */
  createPairing: () => request("POST", "/api/linkedin/devices/pairing", PairingCreated),
  /** Admin. The paired computers, newest first, removed ones included. */
  listDevices: () => request("GET", "/api/linkedin/devices", DeviceList),
  /** Admin. The device stops working at once; it can be paired again with a new code. */
  removeDevice: (id: string) => request("DELETE", `/api/linkedin/devices/${enc(id)}`, DeviceView),

  /** Reviewer or Admin. The company's saved contacts (at most 10). A Researcher gets 403: names are personal data. */
  listContacts: (companyId: string) => request("GET", `/api/companies/${enc(companyId)}/contacts`, ContactList),
  /** The link is normalised by the server; a link that is not a personal profile is refused with the contract's sentence. */
  addContact: (companyId: string, input: ContactInput) => request("POST", `/api/companies/${enc(companyId)}/contacts`, ContactView, input),
  /** Changing the link means another person: the connection state goes back to Not connected. */
  updateContact: (id: string, patch: ContactPatch) => request("PATCH", `/api/linkedin/contacts/${enc(id)}`, ContactView, patch),
  /** Removes the contact and cancels the tasks that name it. */
  removeContact: (id: string) => request("DELETE", `/api/linkedin/contacts/${enc(id)}`, Removed),
  /** A person's correction: only CONNECTED or NOT_CONNECTED, and never while a connection request is queued. */
  setConnection: (id: string, state: SetConnectionInput["state"]) => request("PUT", `/api/linkedin/contacts/${enc(id)}/connection`, ContactView, { state }),

  /** Queues one connection request. One click, one task: there is no bulk call. */
  queueConnect: (contactId: string) => request("POST", "/api/linkedin/tasks", TaskView, { kind: "CONNECT", contact_id: contactId }),
  /**
   * Queues one approved draft for one contact. `followUpDays` is the same quick pick as Mark as sent (3, 5 or 7 days, or none). A contact who has not accepted yet makes the
   * task wait for the acceptance. There is no bulk call.
   */
  queueMessage: (draftId: string, contactId: string, followUpDays: FollowUpDays = null) =>
    request("POST", "/api/linkedin/tasks", TaskView, { kind: "MESSAGE", draft_id: draftId, contact_id: contactId, follow_up_days: followUpDays }),
  /** CR-018 F2: asks the companion to look for people at ONE company (Reviewer or Admin). One click, one task. The server answers with its own sentence when the companion is off or paused. */
  queueFindContacts: (companyId: string) => request("POST", "/api/linkedin/tasks", TaskView, { kind: "FIND_CONTACTS", company_id: companyId }),
  /** CR-018 F3: asks the companion to read the conversation with ONE contact once (Reviewer or Admin). One click, one task. */
  queueCheckReply: (contactId: string) => request("POST", "/api/linkedin/tasks", TaskView, { kind: "CHECK_REPLY", contact_id: contactId }),
  /** Reviewer or Admin. `active` is queued, waiting and being worked on; `finished` is done, failed, cancelled and needs a person. At most 200, newest first. */
  listTasks: (state: "active" | "finished" | "all" = "all") => request("GET", `/api/linkedin/tasks?state=${enc(state)}`, TaskList),
  /** Only a QUEUED or WAITING task can be cancelled; anything else is a 409 with a plain sentence. */
  cancelTask: (id: string) => request("POST", `/api/linkedin/tasks/${enc(id)}/cancel`, TaskView),

  /** Every role. What the companion did today, this hour and this week against the limits. Numbers only: no name, no link. */
  usage: () => request("GET", "/api/linkedin/usage", LinkedinUsage),
};
