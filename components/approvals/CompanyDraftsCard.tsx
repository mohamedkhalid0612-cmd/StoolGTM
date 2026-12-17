"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { FilePenLine } from "lucide-react";
import { AUTOPILOT_RELEASED_NOTE } from "@/lib/contracts/autopilot";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { DraftHistoryItem, DraftView } from "@/lib/contracts/draft";
import { ApiClientError } from "@/lib/ui/api";
import { draftsApi } from "@/lib/ui/api-m5";
import { generateDraftAndWait, pendingDraftTask, resumeDraftTask } from "@/lib/ui/drafts-generate";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { rewriteNeedsConfirm, shortDate, writeBlockedReason, writeRoleReason } from "@/lib/ui/approvals";
import { releasedByAutopilot } from "@/lib/ui/autopilot";
import { chainOf } from "@/lib/ui/followup";
import { can } from "@/lib/ui/permissions";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { AutopilotBadge } from "@/components/autopilot/parts";
import { SkeletonBlock } from "@/components/icp/parts";
import { useSession } from "@/components/shell/SessionProvider";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { DraftWaiting } from "./DraftWaiting";
import { FollowUpChain } from "./FollowUpChain";

const NOT_WRITTEN = "The draft could not be written. Nothing was saved. Please try again.";

/** One short sentence for a failed write. A refusal (409) and a failed check carry their own plain reason; anything else gets the generic line. */
export function failureText(e: unknown): string {
  if (e instanceof ApiClientError && (e.status === 409 || e.status === 422 || e.status === 403)) return e.message || NOT_WRITTEN;
  if (e instanceof ApiClientError && e.code === "NETWORK") return e.message || NOT_WRITTEN;
  return NOT_WRITTEN;
}

/**
 * "Write a draft" or "Write again", the link to the queue, and the reason in words when the button is off. The button is dimmed (aria-disabled, so it
 * stays focusable and a screen reader reads why), never hidden. `blocked` is the reason; `mayWrite` is false for a person who holds only the Reviewer role.
 */
export function WriteControls({ label, primary, blocked, mayWrite, mayDecide, onWrite }: { label: string; primary: boolean; blocked: string | null; mayWrite: boolean; mayDecide: boolean; onWrite: () => void }) {
  const whyId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Btn variant={primary ? "pri" : "sec"} aria-disabled={blocked !== null || undefined} aria-describedby={blocked ? whyId : undefined} onClick={onWrite}>
          <FilePenLine aria-hidden className="size-4" />
          {label}
        </Btn>
        <Link href="/approvals" className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
          Go to the approval queue
        </Link>
      </div>
      {blocked ? (
        <p id={whyId} className="m-0 text-[13px] leading-snug text-ink-muted">
          {blocked}
        </p>
      ) : null}
      {!mayDecide && mayWrite ? <p className="m-0 text-[13px] leading-snug text-ink-muted">You can write drafts and read them. Only a reviewer or admin can approve, edit, reject or copy one.</p> : null}
    </div>
  );
}

/**
 * The draft card of the company page (M5): the state of this company's draft, the versions, and "Write a draft" / "Write again".
 *
 * - Production answers one request (201). In development the AI step can wait for Claude Code (202): the card shows the waiting line and the task, and
 *   picks the task up again after a reload instead of starting a second draft.
 * - A draft that failed its checks twice comes back as NEEDS_RESOLUTION. The card says it needs a person; it is never described as ready.
 * - The button is dimmed with its reason in words when the person holds only the Reviewer role (writing is for a researcher or admin, PRD 5.2), the
 *   company is not Researched or is on hold, or the newest version is approved or exported. The server decides every time (a refusal is a 403 or a 409
 *   with a plain reason and nothing is written), so this only saves a wasted click.
 * - Nothing here approves, copies or sends. Reading and deciding happen on the approval page.
 */
export function CompanyDraftsCard({ company }: { company: Pick<CompanyDetail, "id" | "name" | "status"> }) {
  const { me } = useSession();
  const [list, setList] = useState<DraftHistoryItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<{ waiting: WaitingInfo | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [result, setResult] = useState<Pick<DraftView, "id" | "version" | "state"> | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setList((await draftsApi.getCompanyDrafts(company.id)).drafts);
    } catch {
      setLoadError(true);
    }
  }, [company.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const announce = (r: Pick<DraftView, "id" | "version" | "state">) => {
    setResult(r);
    setTimeout(() => noticeRef.current?.focus(), 80);
  };

  // A reload while the AI step was running: pick the task up again instead of offering to start a second draft.
  useEffect(() => {
    if (!pendingDraftTask(company.id)) return;
    let cancelled = false;
    (async () => {
      setBusy({ waiting: null });
      try {
        const res = await resumeDraftTask(company.id, (w) => !cancelled && setBusy({ waiting: w }));
        if (res && !cancelled) {
          await load();
          announce(res);
        }
      } catch (e) {
        if (!cancelled) setActionError(failureText(e));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per company on mount; `load` only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id]);

  async function write() {
    setActionError(null);
    setResult(null);
    setBusy({ waiting: null });
    try {
      const res = await generateDraftAndWait(company.id, (w) => setBusy({ waiting: w }));
      await load();
      announce(res);
    } catch (e) {
      setActionError(failureText(e));
      await load(); // a refused or failed draft may still have changed the list: show it as it is now
    } finally {
      setBusy(null);
    }
  }

  // CR-015 phase D: the list holds two chains, the first message (sequence 1) and its follow-up (sequence 2); versions count inside each. This card writes and
  // decides only the first message; the follow-up chain is listed below it and is written from the Outreach page.
  const first = chainOf(list, 1);
  const followUps = chainOf(list, 2) ?? [];
  const answers = chainOf(list, 3) ?? []; // CR-018 F4: answers to replies, written by Autopilot
  const newest = first && first.length > 0 ? first[0] : null;
  // Writing a draft is for a researcher or admin (PRD 5.2): the role reason comes first, then the company's and the draft's own state.
  const roleBlock = me ? writeRoleReason(me.roles) : null;
  const blocked = list === null ? null : (roleBlock ?? writeBlockedReason(company.status, newest?.state ?? null));
  const label = newest ? "Write again" : "Write a draft";
  const decides = can(me?.roles, "review");

  function onWrite() {
    if (blocked !== null || busy) return;
    if (newest && rewriteNeedsConfirm(newest.state)) setConfirmOpen(true);
    else void write();
  }

  return (
    <BentoCard title="Draft message" description="One short message for this company. Every sentence cites a fact from the research. Nothing is sent by this product." bodyClassName="gap-3.5">
      {busy ? (
        <DraftWaiting company={company.name} waiting={busy.waiting} />
      ) : loadError ? (
        <Banner tone="danger" title="The drafts could not be read" action={<Btn size="sm" onClick={() => void load()}>Try again</Btn>}>
          Nothing was changed. Please try again.
        </Banner>
      ) : list === null ? (
        <div role="status" aria-label="Reading the drafts" className="flex flex-col gap-2">
          <SkeletonBlock className="h-5 w-2/3" />
          <SkeletonBlock className="h-5 w-1/2" />
        </div>
      ) : (
        <>
          {followUps.length > 0 || answers.length > 0 ? <h3 className="m-0 text-[13px] font-semibold text-ink-muted">First message</h3> : null}
          {newest ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <b className="text-sm font-semibold text-ink">Version {newest.version}</b>
              <StatusBadge status={newest.state} />
              {releasedByAutopilot(newest) ? <AutopilotBadge /> : null}
              <span className="text-[13px] text-ink-muted">{shortDate(newest.created_at)}</span>
              <Btn variant="pri" size="sm" href={`/approvals/${encodeURIComponent(newest.id)}`} className="ml-auto">
                Open the draft
              </Btn>
            </div>
          ) : (
            <p className="m-0 text-sm text-ink-muted">No draft has been written for this company yet.</p>
          )}

          {newest?.state === "NEEDS_RESOLUTION" ? (
            <Banner tone="warn" title="Needs a person: not ready for review">
              The last draft failed our checks twice, so it can&apos;t be approved or copied. Open it to see the reasons, or write it again.
            </Banner>
          ) : null}
          {releasedByAutopilot(newest) ? <Banner tone="info">{AUTOPILOT_RELEASED_NOTE}</Banner> : null}
        </>
      )}

      {result ? (
        <div ref={noticeRef} tabIndex={-1} className="rounded-2xl outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          {result.state === "NEEDS_RESOLUTION" ? (
            <Banner tone="warn" title="Needs a person: not ready for review">
              Version {result.version} failed our checks twice, so it can&apos;t be approved.{" "}
              <Link href={`/approvals/${encodeURIComponent(result.id)}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
                Open it to see the reasons
              </Link>
              .
            </Banner>
          ) : (
            <Banner tone="ok" title={`Version ${result.version} is written`}>
              It passed our checks and is waiting in the approval queue.{" "}
              <Link href={`/approvals/${encodeURIComponent(result.id)}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
                Open the draft
              </Link>
              .
            </Banner>
          )}
        </div>
      ) : null}
      {actionError ? (
        <Banner tone="danger" title="No draft was written">
          {actionError}
        </Banner>
      ) : null}

      {list !== null && !loadError && !busy ? <WriteControls label={label} primary={!newest} blocked={blocked} mayWrite={!roleBlock} mayDecide={decides} onWrite={onWrite} /> : null}

      {first !== null && first.length > 1 ? (
        <ol aria-label="Earlier versions, newest first" className="m-0 flex list-none flex-col gap-1.5 p-0">
          {first.slice(1).map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-3.5 py-1.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
              <Link href={`/approvals/${encodeURIComponent(v.id)}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
                Version {v.version}
              </Link>
              <StatusBadge status={v.state} />
              {releasedByAutopilot(v) ? <AutopilotBadge /> : null}
              <span className="ml-auto text-[13px] text-ink-muted">{shortDate(v.created_at)}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {followUps.length > 0 ? <FollowUpChain versions={followUps} /> : null}
      {answers.length > 0 ? <FollowUpChain versions={answers} kind="reply" /> : null}

      <ConfirmDialog
        open={confirmOpen}
        title="Write a new version?"
        confirmLabel="Yes, write again"
        confirmVariant="primary"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void write();
        }}
      >
        Version {newest?.version} is{newest?.state === "REVOKED" ? " back in review after its approval was revoked" : " waiting for review"}. The new version becomes the one that can be approved. Version{" "}
        {newest?.version} stays in the list as history.
      </ConfirmDialog>
    </BentoCard>
  );
}
