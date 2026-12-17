"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ContactView, LinkedinSettingsView, TaskView } from "@/lib/contracts/linkedin";
import { LINKEDIN_CONTACTS_PER_COMPANY_MAX } from "@/lib/contracts/linkedin";
import { linkedinApi } from "@/lib/ui/api-linkedin";

export interface CompanyLinkedin {
  /** Null until the first answer. */
  settings: LinkedinSettingsView | null;
  contacts: ContactView[] | null;
  max: number;
  /** Every task of this company, newest first (the contacts card shows the active one per contact; the approval card shows the one for its draft). */
  tasks: TaskView[];
  error: string | null;
  loaded: boolean;
  reload: () => Promise<void>;
}

/**
 * What the LinkedIn cards of one company need: the settings (why a button is off), the saved contacts and the tasks of this company. Only for a Reviewer or Admin: `enabled` is false
 * for a Researcher, and then no request is made at all (the contacts and the queue answer 403 to a Researcher, because they name people). After any change a card calls `reload`, so
 * what is on screen is what is stored.
 */
export function useCompanyLinkedin(companyId: string, enabled: boolean): CompanyLinkedin {
  const [settings, setSettings] = useState<LinkedinSettingsView | null>(null);
  const [contacts, setContacts] = useState<ContactView[] | null>(null);
  const [max, setMax] = useState<number>(LINKEDIN_CONTACTS_PER_COMPANY_MAX);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) return;
    const ticket = ++latest.current;
    try {
      const [s, c, t] = await Promise.all([linkedinApi.getSettings(), linkedinApi.listContacts(companyId), linkedinApi.listTasks("all")]);
      if (ticket !== latest.current) return;
      setSettings(s);
      setContacts(c.contacts);
      setMax(c.max);
      setTasks(t.items.filter((x) => x.company_id === companyId));
      setError(null);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [companyId, enabled]);

  useEffect(() => {
    // Fetch on mount and when the company changes; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return { settings, contacts, max, tasks, error, loaded: contacts !== null, reload };
}
