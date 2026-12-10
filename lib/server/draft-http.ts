/** Small request helpers for the draft routes. */
import type { ZodType } from "zod";
import { parseBody } from "./http";

/** A body that may be left out (approve without consent, revoke): an empty body means `{}`, anything else must pass the schema. */
export async function parseOptionalBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const text = await req.text();
  if (text.trim() === "") return schema.parse({});
  return parseBody(new Request(req.url, { method: "POST", body: text }), schema);
}
