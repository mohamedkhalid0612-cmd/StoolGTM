/**
 * "I dealt with this on LinkedIn" as one plain function (CR-018 phases F3 and F4), so the rule of the button is tested without a browser: ONE request, `PUT /api/replies/:id` with
 * `{ action: "HANDLED" }`, and nothing is shown as done before the server has answered (no optimistic update). A refusal or a failure gives the server's own sentence and changes nothing. The
 * function never touches the reply's text or the contact's name, and never logs.
 */
import type { ReplyView } from "@/lib/contracts/replies";
import { ApiClientError } from "@/lib/ui/api";
import { repliesApi } from "@/lib/ui/api-replies";
import { HANDLED_FAILED, HANDLED_GONE } from "@/lib/ui/replies";

export type HandledResult = { ok: true; reply: ReplyView } | { ok: false; message: string };

export async function markReplyHandled(id: string, api: Pick<typeof repliesApi, "markHandled"> = repliesApi): Promise<HandledResult> {
  try {
    return { ok: true, reply: await api.markHandled(id) };
  } catch (e) {
    // 404 is the server's bare "Not found": say it in plain words. Every other refusal (the 409 "This reply is not waiting for a person.", a 403) is shown with the server's own sentence.
    if (e instanceof ApiClientError && e.status === 404) return { ok: false, message: HANDLED_GONE };
    return { ok: false, message: e instanceof Error && e.message ? e.message : HANDLED_FAILED };
  }
}
