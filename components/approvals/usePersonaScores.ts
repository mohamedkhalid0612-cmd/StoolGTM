"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { PersonaController } from "./persona-controller";
import type { PersonaState } from "./persona-model";

/**
 * The scoring of one draft version for the approval view: reads it when the panel appears, follows a scoring that is in progress, and lets the person start
 * one. A new `draftId` (the next draft, or a new version after an edit) gets a fresh controller. Leaving the page stops the polling: the effect's cleanup
 * is `controller.stop()`. All the behaviour is in `PersonaController`; this hook only connects it to React.
 */
export function usePersonaScores(draftId: string): { state: PersonaState; score: () => Promise<void>; reload: () => void } {
  const controller = useMemo(() => new PersonaController(draftId), [draftId]);
  useEffect(() => {
    controller.start();
    return controller.stop;
  }, [controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  return { state, score: controller.score, reload: controller.reload };
}
