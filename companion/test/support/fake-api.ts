/**
 * An in-memory HTTP server that speaks the companion contract (lib/contracts/linkedin.ts) on 127.0.0.1 and an ephemeral port: pair, heartbeat, claim and result. Every request body is checked with
 * the contract's own zod schemas and every answer it sends is checked with them too, so the companion is tested against the contract and not against its own idea of it.
 *
 * It records what it received (the route, whether the Authorization header held exactly the device token, the body) and lets a test script the answers: tasks, reasons, errors, a revoked device,
 * a redirect, a skewed server clock.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import {
  ClaimRequest,
  ClaimResponse,
  CompanionResult,
  HeartbeatResponse,
  PairRequest,
  PairResponse,
  type ClaimedTask,
  type NoTaskReason,
} from "../../../lib/contracts/linkedin";

export interface Received {
  route: "pair" | "heartbeat" | "claim" | "result";
  /** True when the Authorization header was exactly `Bearer <the device token>`. */
  authorized: boolean;
  hadAuthorizationHeader: boolean;
  taskId?: string;
  body: unknown;
}

export type ScriptedClaim = { task: ClaimedTask } | { reason: NoTaskReason; retry?: number } | { status: number; body?: unknown } | { redirect: string } | { raw: unknown };

export interface FakeApi {
  origin: string;
  token: string;
  deviceId: string;
  received: Received[];
  /** Results accepted, in order. */
  results: { taskId: string; body: CompanionResult }[];
  /** One-time pairing codes that work. */
  codes: Set<string>;
  claims: ScriptedClaim[];
  state: "ACTIVE" | "DISABLED" | "PAUSED" | "KILLED";
  /** Added to the server's clock in heartbeats (a computer whose clock is off). */
  clockOffsetMs: number;
  revoked: boolean;
  /** Statuses to answer the next result calls with, before any normal answer (a lost connection is `0`). */
  resultFailures: number[];
  heartbeatFailures: number[];
  close(): Promise<void>;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

export async function startFakeApi(): Promise<FakeApi> {
  const token = `stc_${randomBytes(32).toString("hex")}`;
  const api: FakeApi = {
    origin: "",
    token,
    deviceId: "d0d0d0d0-0000-4000-8000-000000000001",
    received: [],
    results: [],
    codes: new Set(),
    claims: [],
    state: "ACTIVE",
    clockOffsetMs: 0,
    revoked: false,
    resultFailures: [],
    heartbeatFailures: [],
    close: async () => {},
  };

  const server: Server = createServer(async (req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const error = (status: number, code: string, message: string) => json(status, { error: { code, message } });
    const raw = await readBody(req);
    let body: unknown = undefined;
    try {
      body = raw === "" ? undefined : JSON.parse(raw);
    } catch {
      return error(400, "VALIDATION_FAILED", "The request body must be valid JSON.");
    }
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const authHeader = req.headers.authorization;
    const authorized = authHeader === `Bearer ${token}`;
    const note = (route: Received["route"], extra: Partial<Received> = {}) =>
      api.received.push({ route, authorized, hadAuthorizationHeader: authHeader !== undefined, body, ...extra });

    if (req.method !== "POST") return error(405, "NOT_FOUND", "Not found");

    if (path === "/api/companion/pair") {
      note("pair");
      const parsed = PairRequest.safeParse(body);
      if (!parsed.success || !api.codes.has(parsed.data.code)) return error(400, "VALIDATION_FAILED", "That pairing code is not valid or has expired. Ask an Admin for a new one.");
      api.codes.delete(parsed.data.code);
      const answer = { device_id: api.deviceId, token, api_version: 1 as const };
      PairResponse.parse(answer);
      return json(200, answer);
    }

    // everything else needs the device token
    if (!authorized || api.revoked) return error(401, "UNAUTHENTICATED", "This device is not known or was revoked.");

    if (path === "/api/companion/heartbeat") {
      note("heartbeat");
      const failure = api.heartbeatFailures.shift();
      if (failure !== undefined) return failure === 0 ? req.socket.destroy() : error(failure, "INTERNAL", "boom");
      const answer = { server_time: new Date(Date.now() + api.clockOffsetMs).toISOString(), state: api.state, api_version: 1 as const, min_poll_seconds: 30 };
      HeartbeatResponse.parse(answer);
      return json(200, answer);
    }

    if (path === "/api/companion/claim") {
      note("claim");
      if (!ClaimRequest.safeParse(body ?? {}).success) return error(400, "VALIDATION_FAILED", "Some fields are missing or invalid.");
      const next = api.claims.shift();
      if (next && "redirect" in next) {
        res.writeHead(302, { location: next.redirect });
        return res.end();
      }
      if (next && "raw" in next) return json(200, next.raw);
      if (next && "status" in next) return json(next.status, next.body ?? { error: { code: "INTERNAL", message: "x" } });
      const answer =
        next && "task" in next
          ? { task: next.task, reason: null, retry_after_seconds: 30 }
          : { task: null, reason: next && "reason" in next ? next.reason : "NOTHING_QUEUED", retry_after_seconds: next && "retry" in next && next.retry ? next.retry : 30 };
      ClaimResponse.parse(answer);
      return json(200, answer);
    }

    const m = /^\/api\/companion\/tasks\/([^/]+)\/result$/.exec(path);
    if (m) {
      note("result", { taskId: decodeURIComponent(m[1]) });
      const failure = api.resultFailures.shift();
      if (failure !== undefined) return failure === 0 ? req.socket.destroy() : error(failure, failure >= 500 ? "INTERNAL" : "CONFLICT", "no");
      const parsed = CompanionResult.safeParse(body);
      if (!parsed.success) return error(400, "VALIDATION_FAILED", "Some fields are missing or invalid.");
      api.results.push({ taskId: decodeURIComponent(m[1]), body: parsed.data });
      return json(200, { accepted: true });
    }
    return error(404, "NOT_FOUND", "Not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  api.origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  api.close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return api;
}

/** A task as the server hands it out. */
export const claimedTask = (kind: "CONNECT" | "CHECK_CONNECTION", o: { id: string; url: string; lease?: string }): ClaimedTask => ({
  task_id: o.id,
  kind,
  profile_url: o.url,
  lease_expires_at: o.lease ?? new Date(Date.now() + 300_000).toISOString(),
});
export const claimedMessage = (o: { id: string; url: string; text: string; hash: string; lease?: string }): ClaimedTask => ({
  task_id: o.id,
  kind: "MESSAGE",
  profile_url: o.url,
  lease_expires_at: o.lease ?? new Date(Date.now() + 300_000).toISOString(),
  text: o.text,
  text_hash: o.hash,
});
/** CR-018: a people search of one company, as the server hands it out (no profile link, five cards at most). */
export const claimedFind = (o: { id: string; company: string; titles: string[]; lease?: string }): ClaimedTask => ({
  task_id: o.id,
  kind: "FIND_CONTACTS",
  lease_expires_at: o.lease ?? new Date(Date.now() + 300_000).toISOString(),
  company_name: o.company,
  title_keywords: o.titles,
  max_results: 5,
});
/** CR-018: a conversation check of one contact (the contact's own last five messages at most). */
export const claimedReply = (o: { id: string; url: string; lease?: string }): ClaimedTask => ({
  task_id: o.id,
  kind: "CHECK_REPLY",
  profile_url: o.url,
  lease_expires_at: o.lease ?? new Date(Date.now() + 300_000).toISOString(),
  max_messages: 5,
});
