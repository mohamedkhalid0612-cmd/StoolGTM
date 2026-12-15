/**
 * Practice-mode answer for the reader-score routes of the approval view (CR-014). The sample set does not run the readers: it answers "not scored" and offers no
 * scoring, so the approval view loads in practice mode instead of asking a real server it has no session with. (Added with CR-015 phase D so a follow-up draft
 * can be opened and tried without a server; nothing about scoring itself is mocked.)
 *
 *   GET  /api/drafts/:id/persona-scores    PersonaScoreView with state NOT_SCORED and can_score false
 *   POST /api/drafts/:id/persona-scores    409 with a plain sentence
 */
import { http, HttpResponse } from "msw";
import { PERSONA_SCORE_LABEL, PERSONA_SCORE_MAX_PER_VERSION } from "@/lib/contracts/persona-score";
import type { MockDb } from "./state";

const NOT_IN_PRACTICE = "Reader scores are not available in the practice set.";

export function personaHandlers(db: MockDb) {
  const gone = () => HttpResponse.json({ error: { code: "UNAUTHENTICATED", message: "Your session has ended. Please sign in again." } }, { status: 401 });
  const notFound = () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "We could not find that." } }, { status: 404 });
  return [
    http.get("*/api/drafts/:id/persona-scores", ({ params }) => {
      if (!db.signedIn) return gone();
      const draft = db.drafts.find((d) => d.id === params.id);
      if (!draft) return notFound();
      return HttpResponse.json({
        draft_id: draft.id,
        draft_version: draft.version,
        state: "NOT_SCORED",
        result: null,
        scored_at: null,
        label: PERSONA_SCORE_LABEL,
        warning: null,
        failure: null,
        scorings_used: 0,
        scorings_max: PERSONA_SCORE_MAX_PER_VERSION,
        can_score: false,
      });
    }),
    http.post("*/api/drafts/:id/persona-scores", () => {
      if (!db.signedIn) return gone();
      return HttpResponse.json({ error: { code: "CONFLICT", message: NOT_IN_PRACTICE } }, { status: 409 });
    }),
  ];
}
