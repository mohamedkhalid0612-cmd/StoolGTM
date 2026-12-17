"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Globe, Layers } from "lucide-react";
import { AUTOPILOT_RELEASED_NOTE } from "@/lib/contracts/autopilot";
import type { DraftHistoryItem, DraftView } from "@/lib/contracts/draft";
import type { OutreachChannel, OutreachMessageView } from "@/lib/contracts/outreach";
import { draftsApi } from "@/lib/ui/api-m5";
import { ApiClientError } from "@/lib/ui/api";
import {
  approveGate,
  approveRequest,
  actionGate,
  COPY_CONFIRM_TEXT,
  copyNeedsConfirm,
  failureLines,
  groupEvidence,
  highlighted,
  isTypingTarget,
  neighbours,
  orderQueue,
  shortcutFor,
  shortDate,
  stateNote,
  stashNotice,
  STILL_WORKING_STATES,
  takeNotice,
  VIEW_ONLY_TEXT,
  VIEW_ONLY_TITLE,
  warningNotes,
  type ActiveLink,
  type ShortcutAction,
} from "@/lib/ui/approvals";
import { releasedByAutopilot } from "@/lib/ui/autopilot";
import { chainOf, draftTitle, isFollowUp, isReply, newestVersionOf, sequenceOf } from "@/lib/ui/followup";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SkeletonBlock, SkeletonCard } from "@/components/icp/parts";
import { AutopilotBadge } from "@/components/autopilot/parts";
import { LinkedinSendCard } from "@/components/linkedin/LinkedinSendCard";
import { OutreachCard } from "@/components/outreach/OutreachCard";
import { DecisionPanel, type Busy } from "./DecisionPanel";
import { EditForm } from "./EditForm";
import { EvidenceColumn } from "./EvidenceColumn";
import { FollowUpChecks, FollowUpNote, ReplyChecks, ReplyNote } from "./FollowUpParts";
import { Message } from "./Message";
import { personaPanelApplies } from "./persona-model";
import { PersonaSection } from "./PersonaPanel";
import { RejectDialog } from "./RejectDialog";
import { Shortcuts } from "./Shortcuts";
import { Versions } from "./Versions";
import { saveTextFile } from "./saveTextFile";

type Notice = { tone: "info" | "ok" | "warn" | "danger"; title: string; text?: string };
type Ask = "email" | "linkedin" | "export";

const LABEL = "text-[13px] font-semibold text-ink-muted";

/** "Germany (DE)" for the codes the product knows, the plain code for any other. */
function countryName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

function ApprovalLoading() {
  return (
    <div role="status" aria-label="Loading draft" className="flex flex-col gap-4">
      <SkeletonCard className="min-h-[140px]">
        <SkeletonBlock className="h-8 w-[40%]" />
      </SkeletonCard>
      <div aria-hidden className="grid gap-4 xl:grid-cols-12">
        <SkeletonCard className="min-h-[360px] xl:col-span-7">
          <SkeletonBlock className="h-16 w-full" />
          <SkeletonBlock className="h-16 w-full" />
          <SkeletonBlock className="h-16 w-full" />
        </SkeletonCard>
        <SkeletonCard className="min-h-[360px] xl:col-span-5">
          <SkeletonBlock className="h-24 w-full" />
          <SkeletonBlock className="h-24 w-full" />
        </SkeletonCard>
      </div>
    </div>
  );
}

/**
 * The approval view (PRD §6.5 "Approval view", the key screen; M5 decisions 7 to 12 and 16): the message on the left, each sentence linked to the facts it
 * cites on the right (source link, date and quote), the warnings, the footer reminder the server sends, and the decision: Reject with a required reason,
 * Edit (a new version, checked again), Approve, then Revoke, Copy email, Copy for LinkedIn and Export CSV. Shortcuts: A approve, R reject, E edit, J and K next
 * and previous draft in the queue.
 *
 * What the server says is what the screen shows: `can` switches each button, `warnings` and `validation` explain, `consent_required` brings the Germany box
 * (Approve stays off until it is ticked and the request carries `consent_confirmed: true`). The AI has no part here and nothing is sent by this product:
 * there is no Send button and no bulk button. All draft text, quotes and reasons are rendered as text, never as HTML, and none of it is logged.
 */
export function ApprovalView({ id }: { id: string }) {
  const router = useRouter();
  const { me } = useSession();
  const roles = useMemo(() => me?.roles ?? [], [me]);
  const canReview = can(roles, "review");

  const [view, setView] = useState<DraftView | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);
  const [queueIds, setQueueIds] = useState<string[] | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [versions, setVersions] = useState<DraftHistoryItem[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveLink>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [fallback, setFallback] = useState<{ label: string; text: string } | null>(null);
  /** CR-015: the channel this draft was last copied for in THIS visit. It pre-ticks Mark as sent; a fresh page load knows nothing and the person chooses. */
  const [lastCopied, setLastCopied] = useState<OutreachChannel | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const working = useRef(false);

  /** The queue and the version list are extras: when they fail the draft is still shown and the page works without J and K or the list. */
  const loadSide = useCallback(
    async (draft: DraftView) => {
      const [queue, list] = await Promise.allSettled([draftsApi.getQueue(), draftsApi.getCompanyDrafts(draft.company_id)]);
      if (queue.status === "fulfilled") {
        const ids = orderQueue(queue.value.items).map((i) => i.id);
        setQueueIds(ids);
        const at = ids.indexOf(draft.id);
        if (at >= 0) setAnchor(at);
      }
      if (list.status === "fulfilled") setVersions(list.value.drafts);
    },
    [],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const draft = await draftsApi.getDraft(id);
      setView(draft);
      void loadSide(draft);
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "Something went wrong.", notFound: e instanceof ApiClientError && e.status === 404 });
    }
  }, [id, loadSide]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A message carried over from the page before (an edit made this version).
  useEffect(() => {
    const carried = takeNotice();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (carried) setNotice({ tone: "ok", title: carried, text: "It passed our checks and is ready for review." });
  }, []);

  // A draft that is still being written or checked: look again every few seconds.
  const writingNow = view !== null && STILL_WORKING_STATES.includes(view.state);
  useEffect(() => {
    if (!writingNow) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [writingNow, load]);

  // Versions count per company AND sequence (CR-015 phase D): the newest version of THIS draft's chain, the first message or its follow-up.
  const newest = view ? newestVersionOf(versions, sequenceOf(view)) : null;
  const nav = useMemo(() => neighbours(queueIds ?? [], id, anchor), [queueIds, id, anchor]);
  const groups = useMemo(() => groupEvidence(view?.segments ?? []), [view]);
  const lit = useMemo(() => highlighted(view?.segments ?? [], active), [view, active]);

  function announce(n: Notice) {
    setNotice(n);
    setTimeout(() => noticeRef.current?.focus(), 80);
  }

  /** Runs one action: one at a time (a double click sends one request), then shows what the server answered. */
  async function act(kind: Exclude<Busy, null>, run: () => Promise<DraftView>, ok: (next: DraftView) => Notice) {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    setHint(null);
    setNotice(null);
    try {
      const next = await run();
      setView(next);
      announce(ok(next));
      void loadSide(next);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 404) {
        setError({ message: e.message, notFound: true });
        return;
      }
      const code = e instanceof ApiClientError ? e.status : 0;
      announce({ tone: "danger", title: code === 403 ? "You can't do this" : "Nothing was changed", text: e instanceof Error ? e.message : "That did not work. Please try again." });
      if (code === 403 || code === 409) {
        // The draft may have changed under you (a newer version, a hold, someone else's decision): show what is really there.
        draftsApi.getDraft(id).then(
          (d) => {
            setView(d);
            void loadSide(d);
          },
          () => undefined,
        );
      }
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  function doApprove() {
    if (!view || working.current || editing) return;
    const gate = approveGate(view, roles, consent, newest);
    if (!gate.allowed) {
      setHint(`Approve is off. ${gate.reason}`);
      return;
    }
    void act("approve", () => draftsApi.approve(view.id, approveRequest(view, consent)), () => ({
      tone: "ok",
      title: "Approved",
      text: "You can copy it for email or LinkedIn, or export it. You can revoke the approval until you copy or export it. Nothing is sent by this product.",
    }));
  }

  function doReject(reason: string) {
    if (!view) return;
    setRejectOpen(false);
    void act("reject", () => draftsApi.reject(view.id, { reason }), () => ({ tone: "ok", title: "Your reason is saved", text: "This version can't be approved now. It stays here as history." }));
  }

  function openReject() {
    if (!view || working.current || editing) return;
    const gate = actionGate("reject", view, roles, newest);
    if (!gate.allowed) setHint(`Reject is off. ${gate.reason}`);
    else setRejectOpen(true);
  }

  function startEdit() {
    if (!view || working.current || editing) return;
    const gate = actionGate("edit", view, roles, newest);
    if (!gate.allowed) setHint(`Edit is off. ${gate.reason}`);
    else {
      setHint(null);
      setNotice(null);
      setEditing(true);
    }
  }

  function doRevoke() {
    if (!view) return;
    void act("revoke", () => draftsApi.revoke(view.id), () => ({ tone: "ok", title: "Approval revoked", text: "The draft is back in review. A new approval needs a new decision." }));
    setConsent(false);
  }

  /** The first copy or export of an approved draft asks first, because it ends the right to revoke. */
  function askCopy(what: Ask) {
    if (!view) return;
    if (copyNeedsConfirm(view.state)) setAsk(what);
    else void runCopy(what);
  }

  async function runCopy(what: Ask) {
    if (!view) return;
    setAsk(null);
    setFallback(null);
    if (what === "export") {
      void act("export", async () => {
        const file = await draftsApi.exportCsv([view.id]);
        saveTextFile(file.filename, file.csv, "text/csv;charset=utf-8");
        return draftsApi.getDraft(view.id);
      }, () => ({ tone: "ok", title: "CSV exported", text: "The file was saved by your browser. Check the footer reminder is in every row, then send it yourself. Nothing is sent by this product." }));
      return;
    }
    const label = what === "email" ? "email" : "LinkedIn";
    let byHand = false;
    void act(what === "email" ? "copy-email" : "copy-linkedin", async () => {
      const res = await draftsApi.copy(view.id, what);
      setLastCopied(what);
      try {
        await navigator.clipboard.writeText(res.text);
      } catch {
        // The clipboard was not available (the browser or the page is not allowed). The text is shown so the person can copy it by hand.
        byHand = true;
        setFallback({ label, text: res.text });
      }
      return res.draft;
    }, (next) => ({
      tone: byHand ? "warn" : "ok",
      title: byHand ? `Ready to copy for ${label}` : `Copied for ${label}`,
      text: `${byHand ? "Your browser did not let us use the clipboard, so the text is below: select it and copy it yourself. " : ""}${
        next.state === "EXPORTED" ? "This draft is now marked as exported. Paste it where you send it yourself." : "Paste it where you send it yourself."
      } Nothing is sent by this product.`,
    }));
  }

  /** CR-015: the draft was marked as sent, or its outcome changed. The answer is the message; the draft keeps it in `outreach` so the card shows what is stored. */
  function outreachChanged(message: OutreachMessageView) {
    setView((v) => (v ? { ...v, outreach: { can_mark_sent: false, blocked_reason: null, sent: message } } : v));
  }

  /** CR-015: the server refused Mark as sent (a hold, a second mark, a newer state): read the draft again so the card shows what is really there. */
  function outreachStale() {
    draftsApi.getDraft(id).then(
      (d) => setView(d),
      () => undefined,
    );
  }

  function go(target: string | null) {
    if (target) router.push(`/approvals/${encodeURIComponent(target)}`);
  }

  // Keyboard shortcuts. The handler is rebuilt every render and kept in a ref, so the one listener always calls the latest code.
  const handlers = useRef<Record<ShortcutAction, () => void>>({ approve() {}, reject() {}, edit() {}, next() {}, previous() {} });
  useEffect(() => {
    handlers.current = {
      approve: doApprove,
      reject: openReject,
      edit: startEdit,
      next: () => (nav.nextId ? go(nav.nextId) : setHint("There is no next draft in the queue.")),
      previous: () => (nav.previousId ? go(nav.previousId) : setHint("There is no previous draft in the queue.")),
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutFor(e, { typing: isTypingTarget(e.target as HTMLElement | null), dialogOpen: !!document.querySelector("dialog[open]") });
      if (!action) return;
      e.preventDefault();
      handlers.current[action]();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (error) {
    return (
      <FadeIn>
        <div className="flex flex-col gap-4">
          <BackLink />
          <div className="flex min-h-[366px] items-center justify-center">
            <ErrorBox title={error.notFound ? "Draft not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
          </div>
        </div>
      </FadeIn>
    );
  }
  if (!view) {
    return (
      <FadeIn>
        <div className="flex flex-col gap-4">
          <BackLink />
          <ApprovalLoading />
        </div>
      </FadeIn>
    );
  }

  // The strip for the state is left out while a notice with the same title says it already ("Approved" right after you approved it).
  const stateText = stateNote(view, newest, view.version);
  const note = stateText && notice?.title === stateText.title ? null : stateText;
  const warnings = warningNotes(view.warnings, view.state);
  const failures = failureLines(view.validation);
  const sentenceCount = view.segments.length;

  return (
    <FadeIn>
      <div className="flex flex-col gap-4">
        <BackLink />

        <section aria-labelledby="draft-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-card sm:p-6 lg:flex-row lg:items-start lg:justify-between lg:gap-7">
          <div className="flex min-w-0 flex-col gap-3">
            <h1 id="draft-title" className="m-0 text-[2rem] leading-[1.05] font-medium tracking-[-0.03em] text-ink [overflow-wrap:anywhere] sm:text-display">
              {draftTitle(view)}
            </h1>
            <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2">
              <StatusBadge status={view.state} />
              {releasedByAutopilot(view) ? <AutopilotBadge /> : null}
              <Chip tone="neutral" icon={Layers} label={`Version ${view.version}`} description={newest !== null && view.version < newest ? `An older version. Version ${newest} is the newest.` : isFollowUp(view) ? "The newest version of this follow-up." : isReply(view) ? "The newest version of this answer." : "The newest version of this company's draft."} />
              <span className="inline-flex items-center gap-1.5 text-sm text-ink-muted [overflow-wrap:anywhere]">
                <Globe aria-hidden className="size-4 shrink-0" />
                {view.domain}
              </span>
              <span className="text-sm text-ink-muted">Country: {countryName(view.country)}</span>
            </div>
            <p className="m-0 text-sm text-ink-muted">
              {sentenceCount} {sentenceCount === 1 ? "sentence" : "sentences"} · written {shortDate(view.created_at)}
              {" · "}
              <Link href={`/companies/${encodeURIComponent(view.company_id)}`} className="font-semibold text-link underline underline-offset-[3px]">
                Open the company page
              </Link>
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5 lg:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <Btn variant="ghost" size="sm" aria-disabled={!nav.previousId || undefined} aria-keyshortcuts="K" onClick={nav.previousId ? () => go(nav.previousId) : undefined}>
                <ChevronLeft aria-hidden className="size-4" />
                Previous draft
              </Btn>
              <Btn variant="ghost" size="sm" aria-disabled={!nav.nextId || undefined} aria-keyshortcuts="J" onClick={nav.nextId ? () => go(nav.nextId) : undefined}>
                Next draft
                <ChevronRight aria-hidden className="size-4" />
              </Btn>
            </div>
            <p role="status" className="m-0 text-[13px] text-ink-muted">
              {queueIds === null ? "Reading the queue…" : nav.inQueue ? `Draft ${nav.position} of ${nav.total} waiting for a decision` : nav.total > 0 ? `${nav.total} ${nav.total === 1 ? "draft is" : "drafts are"} waiting for a decision` : "No other draft is waiting"}
            </p>
          </div>
        </section>

        {notice ? (
          <div ref={noticeRef} tabIndex={-1} className="outline-none">
            <Banner tone={notice.tone} title={notice.title}>
              {notice.text}
            </Banner>
          </div>
        ) : null}
        {!canReview ? (
          <Banner tone="info" title={VIEW_ONLY_TITLE}>
            {VIEW_ONLY_TEXT}
          </Banner>
        ) : null}
        {note ? (
          <Banner tone={note.tone} title={note.title}>
            {note.text}
          </Banner>
        ) : null}
        {releasedByAutopilot(view) ? (
          <Banner tone="info">
            {AUTOPILOT_RELEASED_NOTE}
          </Banner>
        ) : null}
        {isFollowUp(view) ? <FollowUpNote of={view.follow_up_to} /> : null}
        {/* CR-018 F4: an answer to a reply says so and points to the Replies page. The reply's own text is never drawn on a draft view. */}
        {isReply(view) ? <ReplyNote /> : null}
        {warnings.map((w) => (
          <Banner key={w.warning} tone={w.tone} title={w.title}>
            {w.text}
          </Banner>
        ))}

        <BentoGrid className="xl:items-start">
          <BentoCell span={{ xl: 7 }}>
            {editing ? (
              <BentoCard title="Edit the draft" bodyClassName="gap-4">
                <EditForm
                  view={view}
                  onCancel={() => setEditing(false)}
                  onSaved={(next) => {
                    setEditing(false);
                    stashNotice(`Saved as version ${next.version}`);
                    router.push(`/approvals/${encodeURIComponent(next.id)}`);
                  }}
                  onConflict={(message) => {
                    setEditing(false);
                    announce({ tone: "danger", title: "Nothing was changed", text: message });
                    void load();
                  }}
                />
              </BentoCard>
            ) : (
              <BentoCard title="Message" description="Point at a sentence, or tab to it, to light up the facts it cites." bodyClassName="gap-4">
                <div className="flex flex-col gap-1">
                  <span className={LABEL}>Subject</span>
                  <p className="m-0 text-base leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{view.subject}</p>
                </div>
                <Message segments={view.segments} validation={view.validation} groups={groups} litSentences={lit.sentences} onActive={setActive} />
              </BentoCard>
            )}

            {failures.length > 0 ? (
              <BentoCard title="Why it failed our checks" tone="sunken" bodyClassName="gap-2">
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {failures.map((f) => (
                    <li key={`${f.where}-${f.message}`} className="text-sm leading-snug text-ink">
                      <b className="font-semibold">{f.where}: </b>
                      {f.message}
                      <span className="block text-[13px] text-ink-muted">Rule: {f.rule}</span>
                    </li>
                  ))}
                </ul>
              </BentoCard>
            ) : null}

            {/* CR-015 phase D: a follow-up that passed shows the rules it passed (V1 to V7). A first message shows no such card. */}
            {!editing && isFollowUp(view) && view.validation?.passed ? <FollowUpChecks /> : null}
            {/* CR-018 F4: an answer that passed shows the rules it passed (A1 to A10). */}
            {!editing && isReply(view) && view.validation?.passed ? <ReplyChecks /> : null}

            {/* CR-014: advice for the person who decides, placed with the message. It is not an input to anything below: nothing that draws or gates a decision button reads `persona` (a test checks this). */}
            {/* CR-018 F4: an answer has no reader score (the reader score is for a first message and a follow-up), so the panel is never drawn for it. */}
            {editing || isReply(view) || !personaPanelApplies(view.state, view.persona) ? null : <PersonaSection draftId={view.id} company={view.company_name} draftState={view.state} companyId={view.company_id} version={view.version} isNewest={newest === null || view.version >= newest} roles={roles} followUpOutreachId={view.follow_up_to?.outreach_id} />}

            {editing ? null : (
              <BentoCard title="Your decision" bodyClassName="gap-3.5">
                <DecisionPanel
                  view={view}
                  roles={roles}
                  newestVersion={newest}
                  consent={consent}
                  onConsent={(checked) => {
                    setConsent(checked);
                    setHint(null); // a hint such as "Tick the consent box first" is out of date once the box is ticked
                  }}
                  busy={busy}
                  onApprove={doApprove}
                  onReject={openReject}
                  onEdit={startEdit}
                  onRevoke={doRevoke}
                  onCopy={(format) => askCopy(format)}
                  onExport={() => askCopy("export")}
                />
                {hint ? (
                  <p role="status" className="m-0 text-[13.5px] leading-snug font-semibold text-warning">
                    {hint}
                  </p>
                ) : null}
                {fallback ? (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="copy-fallback" className="text-[13px] font-semibold text-ink">
                      We could not use your clipboard. Select this text and copy it yourself ({fallback.label}).
                    </label>
                    <textarea id="copy-fallback" readOnly rows={6} value={fallback.text} onFocus={(e) => e.currentTarget.select()} className="block w-full rounded-xl bg-surface px-3 py-2.5 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]" />
                  </div>
                ) : null}
              </BentoCard>
            )}

            {/* CR-016 phase E2: "Send with the LinkedIn companion" for an approved draft (Reviewer and Admin; a Researcher sees nothing here). */}
            {editing ? null : <LinkedinSendCard draft={view} roles={roles} />}

            {editing ? null : <OutreachCard view={view} roles={roles} lastCopied={lastCopied} onChanged={outreachChanged} onStale={outreachStale} />}

            <BentoCard title="Footer reminder" tone="sunken" bodyClassName="gap-2">
              <p className="m-0 text-sm leading-[1.55] text-ink">{view.footer}</p>
              <p className="m-0 text-[13px] leading-snug text-ink-muted">The product adds this reminder to every email copy and every CSV row. The AI never writes or changes it.</p>
            </BentoCard>
          </BentoCell>

          <BentoCell span={{ xl: 5 }} className="xl:sticky xl:top-24 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto xl:pr-1">
            <BentoCard
              title="Evidence"
              description={
                view.warnings.includes("RESEARCH_UPDATED")
                  ? "The facts this draft was checked against. The company was researched again since, so these may differ from the company page."
                  : "The facts this draft was checked against: the page, the date we read it and the quote."
              }
              bodyClassName="gap-3"
            >
              <EvidenceColumn groups={groups} litSources={lit.sources} onActive={setActive} />
            </BentoCard>
            <Versions versions={chainOf(versions, sequenceOf(view))} currentId={view.id} followUp={isFollowUp(view)} reply={isReply(view)} />
            <Shortcuts />
          </BentoCell>
        </BentoGrid>
      </div>

      <RejectDialog open={rejectOpen} busy={busy === "reject"} onConfirm={doReject} onCancel={() => setRejectOpen(false)} followUp={isFollowUp(view)} />

      <ConfirmDialog
        open={ask !== null}
        title={ask === "export" ? "Export this draft as a CSV?" : ask === "linkedin" ? "Copy this draft for LinkedIn?" : "Copy this draft for email?"}
        confirmLabel={ask === "export" ? "Export CSV" : ask === "linkedin" ? "Copy for LinkedIn" : "Copy email"}
        confirmVariant="primary"
        busy={busy !== null}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && void runCopy(ask)}
      >
        {COPY_CONFIRM_TEXT}
      </ConfirmDialog>
    </FadeIn>
  );
}

function BackLink() {
  return (
    <Link href="/approvals" className="-mb-1.5 inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-link underline underline-offset-[3px]">
      <ArrowLeft aria-hidden className="size-4" />
      Back to approvals
    </Link>
  );
}
