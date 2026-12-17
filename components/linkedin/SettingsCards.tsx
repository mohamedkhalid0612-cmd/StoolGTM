"use client";

import { useEffect, useState } from "react";
import { OctagonX, Pause, Play, ShieldCheck } from "lucide-react";
import type { LinkedinSettingsView, LinkedinUsage } from "@/lib/contracts/linkedin";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import { localTime } from "@/lib/ui/date-range";
import { companionStatus, nextAllowedWords, RESUME_EXPLANATION, usageRows } from "@/lib/ui/linkedin";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { BODY, CompanionStatusChip, NOTE } from "./parts";

type ControlAction = "PAUSE" | "RESUME" | "KILL" | "CLEAR_KILL";

/** What the kill switch does, said before it is used: the person confirms with these words in front of them. */
export const KILL_CONSEQUENCES = [
  "Everything that is queued or waiting is cancelled at once.",
  "A task the companion is already working on is finished.",
  "Nothing can be queued again until an Admin clears the kill switch here.",
] as const;

/**
 * The status of the companion and the controls (Admin): Pause or Resume, and the kill switch with its confirmation. A Reviewer or Researcher sees the status and the sentence that
 * explains it, and no button. The server checks the role again; its own words are shown when a call is refused.
 */
export function ControlCard({ settings, canEdit, onChanged }: { settings: LinkedinSettingsView; canEdit: boolean; onChanged: (next: LinkedinSettingsView) => void }) {
  const status = companionStatus(settings);
  const [busy, setBusy] = useState<ControlAction | null>(null);
  const [confirmKill, setConfirmKill] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(action: ControlAction) {
    if (busy) return;
    setProblem(null);
    setBusy(action);
    try {
      onChanged(await linkedinApi.control(action));
      setConfirmKill(false);
    } catch (err) {
      setConfirmKill(false);
      setProblem(err instanceof Error && err.message ? err.message : "That could not be done. Nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <BentoCard title="Status and controls" description="Whether the companion is working, and how to stop it." bodyClassName="gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <CompanionStatusChip status={status} />
        <p className={`${BODY} min-w-0 flex-1 basis-60`}>{status.text}</p>
      </div>
      {problem ? (
        <Banner tone="danger" title="Not done">
          {problem}
        </Banner>
      ) : null}
      {canEdit ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            {settings.paused ? (
              <>
                {settings.pause_reason === "NEEDS_PERSON" ? <p className={NOTE}>{RESUME_EXPLANATION}</p> : null}
                <div>
                  <Btn variant="pri" onClick={() => void run("RESUME")} loading={busy === "RESUME"} disabled={settings.kill_switch}>
                    <Play aria-hidden className="size-4" />
                    Resume the companion
                  </Btn>
                </div>
                {settings.kill_switch ? <p className={NOTE}>Clear the kill switch first.</p> : null}
              </>
            ) : (
              <>
                <div>
                  <Btn variant="sec" onClick={() => void run("PAUSE")} loading={busy === "PAUSE"}>
                    <Pause aria-hidden className="size-4" />
                    Pause the companion
                  </Btn>
                </div>
                <p className={NOTE}>Pausing stops new tasks from starting. What is queued stays queued, and you can resume at any time.</p>
              </>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            {settings.kill_switch ? (
              <>
                <p className={NOTE}>The kill switch is on. Clearing it lets tasks be queued again; the companion starts only when it is not paused.</p>
                <div>
                  <Btn variant="sec" onClick={() => void run("CLEAR_KILL")} loading={busy === "CLEAR_KILL"}>
                    <ShieldCheck aria-hidden className="size-4" />
                    Clear the kill switch
                  </Btn>
                </div>
              </>
            ) : (
              <>
                <div>
                  <Btn variant="dang" onClick={() => setConfirmKill(true)}>
                    <OctagonX aria-hidden className="size-4" />
                    Use the kill switch
                  </Btn>
                </div>
                <p className={NOTE}>For an emergency: it stops everything at once. You will be asked to confirm.</p>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className={NOTE}>Only an Admin can pause, resume or stop the companion.</p>
      )}
      <ConfirmDialog open={confirmKill} title="Use the kill switch?" confirmLabel="Stop everything now" busy={busy === "KILL"} onConfirm={() => void run("KILL")} onCancel={() => setConfirmKill(false)}>
        <p className="m-0">The kill switch stops the LinkedIn companion for your whole organization.</p>
        <ul className="mt-2 mb-0 list-disc pl-5">
          {KILL_CONSEQUENCES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </BentoCard>
  );
}

/** The usage numbers as a list: what the companion did against each limit, and when the next task may start. Pure markup, so it is tested without a browser. */
export function UsageList({ usage, now, timezone }: { usage: LinkedinUsage; now: Date; timezone: string }) {
  const rows = usageRows(usage);
  return (
    <div className="flex flex-col gap-4">
      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.key} className="flex min-w-0 items-baseline justify-between gap-3 border-b border-line pb-2">
            <dt className="text-[13.5px] text-ink-muted">{r.label}</dt>
            <dd className="m-0 text-sm font-semibold whitespace-nowrap text-ink tabular-nums">
              {r.text}
              {r.full ? <span className="font-normal text-ink-muted"> (limit reached)</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      <p className={NOTE}>{nextAllowedWords(usage.next_allowed_at, now, (iso) => localTime(timezone, iso))}</p>
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3">
        {[
          ["Waiting", usage.tasks.queued + usage.tasks.waiting],
          ["Being worked on", usage.tasks.claimed],
          ["Need a person", usage.tasks.needs_person],
          ["Contacts connected", `${usage.contacts.connected} of ${usage.contacts.total}`],
        ].map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[12.5px] text-ink-muted">{label}</dt>
            <dd className="m-0 text-base font-semibold text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Today's numbers (every role): the counters against the limits, from GET /api/linkedin/usage. Numbers only: no name, no link. `refreshKey` changes when the settings change, so the
 * limits shown are the saved ones.
 */
export function UsageCard({ timezone, refreshKey }: { timezone: string; refreshKey: string | null }) {
  const [usage, setUsage] = useState<LinkedinUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());

  useEffect(() => {
    let live = true;
    linkedinApi
      .usage()
      .then((u) => {
        if (live) {
          setUsage(u);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Something went wrong.");
      });
    return () => {
      live = false;
    };
  }, [refreshKey]);

  return (
    <BentoCard title="Today's numbers" description="What the companion did, against your limits." busy={!usage && !error}>
      {error ? <Banner tone="danger">{error}</Banner> : usage ? <UsageList usage={usage} now={now} timezone={timezone} /> : <BentoSkeleton variant="card" label="Loading today's numbers…" chartHeight={90} />}
    </BentoCard>
  );
}
