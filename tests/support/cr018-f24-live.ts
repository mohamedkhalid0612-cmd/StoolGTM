/**
 * Seeding helpers of the LIVE database test of CR-018 phases F2 to F4 (tests/acceptance/rls-cr018-f24-live.test.ts; WS-SEC). Everything here writes with the secret key through the guarded harness
 * (`h.seed`, `h.service`), so it only ever touches a tracked `test_` organization, and it writes the rows the way the SERVER does (the legal move, one step at a time), because the database guards are
 * the thing under test: a helper that skipped a guard would hide the guard. Self-contained on purpose: it imports nothing but the harness and Node, so a change in another helper cannot change what
 * this suite proves.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Harness, HttpResult } from "./supabase";

export const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
export const isoOffset = (ms: number, from = Date.now()): string => new Date(from + ms).toISOString();
export const HOUR = 3_600_000;
export const DAY_MS = 86_400_000;

export interface DbReplyRow {
  id: string; org_id: string; company_id: string; contact_id: string; outreach_id: string | null; text: string | null; text_hash: string; received_at: string; expires_at: string; state: string;
  class: string | null; class_source: string | null; hand_over: string[]; answer_draft_id: string | null; classify_attempts: number; created_at: string; updated_at: string;
}
export interface DbContactRow {
  id: string; org_id: string; company_id: string; name: string; profile_url: string; connection_state: string; added_by: string | null; source: string; do_not_contact: boolean;
  thread_closed_at: string | null; reply_checked_at: string | null;
}

export interface ReplyOver {
  text?: string | null;
  textHash?: string;
  outreachId?: string | null;
  receivedAt?: string;
  expiresAt?: string;
  /** Columns added to or replaced in the row (a refused case). */
  extra?: Record<string, unknown>;
}
export interface ClassifyOver { cls?: string; source?: "rule" | "ai"; handOver?: readonly string[] }

/** One seeder per test file: it counts its own rows so every name, link and text is unique per run. */
export function makeSeeder(h: Harness, mark: string) {
  let n = 0;
  const next = (): number => (n += 1);

  /** A guarded PATCH of one row by id (the harness allows it for a tracked test organization only). */
  const patch = (table: string, org: string, id: string, body: Record<string, unknown>): Promise<HttpResult> =>
    h.service("PATCH", `/${table}?org_id=eq.${org}&id=eq.${id}`, body, "return=representation");
  /** The same, but it must be accepted: a seeding step that the database refuses is a fault of the test, and says so. */
  async function mustPatch(table: string, org: string, id: string, body: Record<string, unknown>, what: string): Promise<void> {
    const r = await patch(table, org, id, body);
    if (r.status >= 300 || !Array.isArray(r.json) || r.json.length !== 1) throw new Error(`seed step "${what}": HTTP ${r.status} ${r.text.slice(0, 240)}`);
  }
  const insert = (table: string, row: Record<string, unknown>): Promise<HttpResult> => h.service("POST", `/${table}`, row, "return=representation");
  const idOf = (r: HttpResult): string | null => (Array.isArray(r.json) ? ((r.json[0] as { id?: string } | undefined)?.id ?? null) : null);
  async function mustInsert(table: string, row: Record<string, unknown>, what: string): Promise<string> {
    const r = await insert(table, row);
    const id = idOf(r);
    if (r.status >= 300 || !id) throw new Error(`seed step "${what}": HTTP ${r.status} ${r.text.slice(0, 240)}`);
    return id;
  }

  async function company(org: string, o: { country?: string; status?: string } = {}): Promise<string> {
    const k = next();
    return mustInsert(
      "companies",
      { org_id: org, name: `cr018 f24 company ${k}`, domain_normalized: `cr018f24-${k}-${h.runId}.example`, country: o.country ?? "GB", source_of_record: "test", collected_on: "2026-11-01", status: o.status ?? "RESEARCHED" },
      "company",
    );
  }

  /** A saved contact. `source` and `addedBy` are written as given (a refused case passes a wrong pair); the default is a person's contact with no `added_by`. */
  function contactRow(org: string, companyId: string, o: { source?: string; addedBy?: string | null; slug?: string; extra?: Record<string, unknown> } = {}): Record<string, unknown> {
    const k = next();
    const slug = o.slug ?? `zq-f24-${h.runId}-${k}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    return {
      org_id: org, company_id: companyId, name: `Zqmark f24 ${h.runId} ${k}`, profile_url: `https://www.linkedin.com/in/${slug}`,
      ...(o.source !== undefined ? { source: o.source } : {}), ...(o.addedBy !== undefined ? { added_by: o.addedBy } : {}), ...(o.extra ?? {}),
    };
  }
  async function contact(org: string, companyId: string, o: Parameters<typeof contactRow>[2] = {}): Promise<DbContactRow> {
    const r = await insert("outreach_contacts", contactRow(org, companyId, o));
    const row = Array.isArray(r.json) ? (r.json[0] as DbContactRow | undefined) : undefined;
    if (r.status >= 300 || !row) throw new Error(`seed step "contact": HTTP ${r.status} ${r.text.slice(0, 240)}`);
    return row;
  }

  function replyRow(org: string, companyId: string, contactId: string, o: ReplyOver = {}): Record<string, unknown> {
    const k = next();
    const text = o.text === undefined ? `Reply ${mark} number ${k}, thanks for the note.` : o.text;
    return {
      org_id: org, company_id: companyId, contact_id: contactId, outreach_id: o.outreachId ?? null, text,
      text_hash: o.textHash ?? sha256Hex(text ?? `no text ${k}`), received_at: o.receivedAt ?? isoOffset(-HOUR), expires_at: o.expiresAt ?? isoOffset(30 * DAY_MS), ...(o.extra ?? {}),
    };
  }
  /** A NEW reply (the only state the guard lets a reply start in). */
  async function reply(org: string, companyId: string, contactId: string, o: ReplyOver = {}): Promise<DbReplyRow> {
    const r = await insert("replies", replyRow(org, companyId, contactId, o));
    const row = Array.isArray(r.json) ? (r.json[0] as DbReplyRow | undefined) : undefined;
    if (r.status >= 300 || !row) throw new Error(`seed step "reply": HTTP ${r.status} ${r.text.slice(0, 240)}`);
    return row;
  }
  /** The move NEW to CLASSIFIED with a class, its source and the hand-over reasons. */
  const classifyBody = (o: ClassifyOver = {}): Record<string, unknown> => ({ state: "CLASSIFIED", class: o.cls ?? "INTERESTED", class_source: o.source ?? "ai", hand_over: [...(o.handOver ?? [])] });
  async function classified(org: string, companyId: string, contactId: string, o: ClassifyOver & ReplyOver = {}): Promise<DbReplyRow> {
    const row = await reply(org, companyId, contactId, o);
    await mustPatch("replies", org, row.id, classifyBody(o), "classify the reply");
    return { ...row, state: "CLASSIFIED", class: o.cls ?? "INTERESTED", class_source: o.source ?? "ai", hand_over: [...(o.handOver ?? [])] };
  }
  const dbReply = async (org: string, id: string): Promise<DbReplyRow> => {
    const rows = await h.readAdmin<DbReplyRow>("replies", `select=*&org_id=eq.${org}&id=eq.${id}`);
    if (!rows[0]) throw new Error(`reply ${id} not found in organization ${org}`);
    return rows[0];
  };
  const dbReplies = (org: string): Promise<DbReplyRow[]> => h.readAdmin<DbReplyRow>("replies", `select=*&org_id=eq.${org}&order=received_at.asc,id.asc`);

  /** A draft of the first-message kind in the state DRAFT_READY (the row a run leaves for a person). `over` changes or adds columns (a sequence-3 draft passes its own). */
  function draftRow(org: string, companyId: string, over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      org_id: org, company_id: companyId, version: 1, subject: `Subject ${mark}`,
      segments: [{ type: "statement", text: `You opened a new site ${mark}`, fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }],
      validator_result: { passed: true, failures: [] }, state: "DRAFT_READY", ...over,
    };
  }
  const draft = (org: string, companyId: string, over: Record<string, unknown> = {}): Promise<string> => mustInsert("drafts", draftRow(org, companyId, over), "draft");
  /** The answer draft of a reply: sequence 3, the reply named, no parent and no requester (the system wrote it). */
  const answerBody = (replyId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ sequence: 3, reply_to_id: replyId, ...over });
  /** A draft that a person approved and then copied out (EXPORTED): the only kind an outreach record can follow. */
  async function exportedDraft(org: string, companyId: string, reviewerId: string, version = 1): Promise<string> {
    const id = await draft(org, companyId, { version });
    await mustPatch("drafts", org, id, { state: "APPROVED", approved_by: reviewerId, approved_at: new Date().toISOString() }, "approve the draft");
    await mustPatch("drafts", org, id, { state: "EXPORTED", exported_at: new Date().toISOString() }, "export the draft");
    return id;
  }
  /** The record that a person sent a draft (an outreach message with no outcome). */
  async function sentMessage(org: string, companyId: string, draftId: string, sentBy: string, over: Record<string, unknown> = {}): Promise<string> {
    return mustInsert("outreach_messages", { org_id: org, company_id: companyId, draft_id: draftId, channel: "linkedin", sent_on: new Date().toISOString().slice(0, 10), sent_by: sentBy, follow_up_on: null, ...over }, "outreach message");
  }
  /** A sent message in one call: company, exported draft, record. */
  async function sent(org: string, reviewerId: string, o: { companyId?: string } = {}): Promise<{ companyId: string; draftId: string; outreachId: string }> {
    const companyId = o.companyId ?? (await company(org));
    const draftId = await exportedDraft(org, companyId, reviewerId);
    return { companyId, draftId, outreachId: await sentMessage(org, companyId, draftId, reviewerId) };
  }

  const uuid = (): string => randomUUID();
  return {
    next, patch, mustPatch, insert, mustInsert, idOf, company, contactRow, contact, replyRow, reply, classifyBody, classified, dbReply, dbReplies, draftRow, draft, answerBody, exportedDraft, sentMessage, sent, uuid,
  };
}
export type Seeder = ReturnType<typeof makeSeeder>;
