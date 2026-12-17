/** Thin HTTP helpers shared by every route handler. */
import { unstable_rethrow } from "next/navigation";
import type { ZodType } from "zod";
import { ApiError } from "./errors";
import { runWithMethod } from "./read-only-guard";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: NO_STORE });
}

/** Validates a request body with a contract schema; failures become VALIDATION_FAILED with per-field messages. */
export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError("VALIDATION_FAILED", "The request body must be valid JSON.", { _: "The request body must be valid JSON." });
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
}

/**
 * Like `parseBody`, but an EMPTY body means `{}` (the schema's defaults apply). For a call whose every field is optional and that a program sends with no body at all (the companion's claim).
 * A body that is not empty must still be valid JSON.
 */
export async function parseOptionalBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim() !== "") {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new ApiError("VALIDATION_FAILED", "The request body must be valid JSON.", { _: "The request body must be valid JSON." });
    }
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
}

/** Validates the query string with a contract schema (same error shape as parseBody). */
export function parseQuery<T>(req: Request, schema: ZodType<T>): T {
  const raw = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length ? issue.path.join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  throw new ApiError("VALIDATION_FAILED", "Some filters are invalid.", fields);
}

/**
 * Wraps a handler so every failure leaves as an ApiError body. Unknown errors never leak details. The request's HTTP method is recorded for the whole call (even when the handler does not read
 * the request), so the read-only guard in `auth.ts` can tell a write from a read in ONE place (M6, FR-CAP-5).
 */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      const first = args[0] as unknown;
      return first instanceof Request ? await runWithMethod(first.method, () => fn(...args)) : await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return Response.json(e.toBody(), { status: e.status, headers: NO_STORE });
      unstable_rethrow(e); // let Next.js internal signals (dynamic rendering) through
      console.error("Unhandled API error:", e instanceof Error ? e.name : "unknown");
      return Response.json(new ApiError("INTERNAL", "Something went wrong. Please try again.").toBody(), { status: 500, headers: NO_STORE });
    }
  };
}
