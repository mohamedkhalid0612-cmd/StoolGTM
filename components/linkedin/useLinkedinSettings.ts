"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LinkedinSettingsView } from "@/lib/contracts/linkedin";
import { linkedinApi } from "@/lib/ui/api-linkedin";

export interface SettingsModel {
  /** Null until the first answer. */
  settings: LinkedinSettingsView | null;
  /** The plain sentence of a failed read, or null. */
  error: string | null;
  reload: () => Promise<void>;
  /** Replaces what is shown with what the server just answered (after a save or a control call). */
  replace: (next: LinkedinSettingsView) => void;
}

/**
 * Reads the LinkedIn companion's settings (every role may read them): the switch, the limits, the pause and the kill switch. The approval view and the contacts of a company page
 * read the same answer to say why a button is off.
 */
export function useLinkedinSettings(): SettingsModel {
  const [settings, setSettings] = useState<LinkedinSettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await linkedinApi.getSettings();
      if (ticket === latest.current) {
        setSettings(next);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const replace = useCallback((next: LinkedinSettingsView) => {
    latest.current += 1; // an older read that is still on its way must not overwrite this
    setSettings(next);
    setError(null);
  }, []);

  return { settings, error, reload, replace };
}
