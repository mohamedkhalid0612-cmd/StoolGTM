"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Archive, ArrowLeft, Check, MailCheck, Pencil, X } from "lucide-react";
import { CAMPAIGN_ARCHIVED_MESSAGE, type CampaignCompanyRow, type CampaignDetail, type CampaignView } from "@/lib/contracts/campaign";
import { ApiClientError } from "@/lib/ui/api";
import { campaignApi } from "@/lib/ui/api-campaign";
import { ARCHIVE_CONFIRM_TEXT, campaignMessagesHref, checkCampaignName, memberCountWords, TRUNCATED_NOTE } from "@/lib/ui/campaign";
import { longDay } from "@/lib/ui/date-range";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { FadeIn } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { FunnelBars } from "./FunnelBars";
import { MembersCards, MembersTable } from "./MembersTable";
import { nameProblem } from "./NewCampaignForm";
import { CampaignChannelWords, CampaignStatusChip } from "./parts";

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";

/**
 * The name of the campaign as the page's heading. A Reviewer or Admin gets a Rename button: it turns the heading into a text box with Save and Cancel (Enter saves,
 * Escape cancels). The new name is checked for length here and for use by the server (without regard to case): a refusal shows the server's sentence under the box and
 * keeps what was typed. Everyone else reads the name only.
 */
export function CampaignTitle({ campaign, canRename, onRename }: { campaign: Pick<CampaignView, "name">; canRename: boolean; onRename: (name: string) => Promise<void> }) {
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(campaign.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const working = useRef(false);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  function stop() {
    setEditing(false);
    setError(null);
    // The focus goes back to the button that opened the box.
    setTimeout(() => renameButton.current?.focus(), 0);
  }

  async function save() {
    if (working.current) return;
    const check = checkCampaignName(draft);
    if (!check.ok) {
      setError(check.message);
      input.current?.focus();
      return;
    }
    if (check.name === campaign.name) {
      stop();
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await onRename(check.name);
      setEditing(false);
      setTimeout(() => renameButton.current?.focus(), 0);
    } catch (e) {
      setError(nameProblem(e) ?? (e instanceof Error && e.message ? e.message : "The name could not be saved. Nothing was changed."));
      input.current?.focus();
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h1 id="campaign-name" className="m-0 text-[2rem] leading-[1.05] font-medium tracking-[-0.03em] text-ink [overflow-wrap:anywhere] sm:text-display">
          {campaign.name}
        </h1>
        {canRename ? (
          <Btn
            ref={renameButton}
            size="sm"
            variant="ghost"
            onClick={() => {
              setDraft(campaign.name);
              setEditing(true);
            }}
            aria-label={`Rename ${campaign.name}`}
          >
            <Pencil aria-hidden className="size-4" />
            Rename
          </Btn>
        ) : null}
      </div>
    );
  }

  const inputId = `${uid}-rename`;
  const errorId = `${uid}-rename-error`;
  return (
    <form
      aria-labelledby="campaign-name"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          stop();
        }
      }}
      className="flex min-w-0 flex-col gap-2"
    >
      <h1 id="campaign-name" className="sr-only">
        {campaign.name}
      </h1>
      <label htmlFor={inputId} className="text-[13px] font-semibold text-ink">
        Campaign name
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <input
          ref={input}
          id={inputId}
          type="text"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          disabled={busy}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`${INPUT} sm:max-w-md`}
        />
        <div className="flex gap-2">
          <Btn type="submit" variant="pri" loading={busy}>
            <Check aria-hidden className="size-4" />
            Save name
          </Btn>
          <Btn variant="ghost" disabled={busy} onClick={stop}>
            <X aria-hidden className="size-4" />
            Cancel
          </Btn>
        </div>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** The calm line at the top of an archived campaign: the server's sentence, and what archiving did. */
export function ArchivedNote() {
  return (
    <Banner tone="warn" title="Archived for good">
      {CAMPAIGN_ARCHIVED_MESSAGE} Its companies are free to join another campaign.{" "}
      <Link href="/campaigns" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
        Go to the campaigns
      </Link>
      .
    </Banner>
  );
}

export interface DetailNotice {
  tone: "ok" | "info";
  text: string;
}

/**
 * The loaded campaign: the name (and Rename), the channel and status, the links and the Archive button, the funnel and the member companies. Pure: the page owns
 * the loading and the calls. `onRemove` and `onArchive` are given only to a person who may change an ACTIVE campaign (the server's `can_manage`).
 */
export function CampaignDetailBody({
  detail,
  canRename,
  onRename,
  onArchive,
  onRemove,
  removing,
  notice,
  problem,
  memberNotice = null,
  memberProblem = null,
  memberNoticeRef,
  archivedNoteRef,
}: {
  detail: CampaignDetail;
  canRename: boolean;
  onRename: (name: string) => Promise<void>;
  onArchive: (() => void) | null;
  onRemove: ((row: CampaignCompanyRow) => void) | null;
  removing: string | null;
  notice: DetailNotice | null;
  problem: string | null;
  /** What happened to a removal: shown above the member table, where the person is looking, not at the top of the page. */
  memberNotice?: DetailNotice | null;
  memberProblem?: string | null;
  memberNoticeRef?: React.Ref<HTMLDivElement>;
  /** Where the focus goes after the campaign was archived: the Archive button it was on is gone. */
  archivedNoteRef?: React.Ref<HTMLDivElement>;
}) {
  const { campaign, companies, truncated } = detail;
  const archived = campaign.status === "ARCHIVED";
  return (
    <>
      <section aria-labelledby="campaign-name" className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-card sm:p-6 md:flex-row md:items-start md:justify-between md:gap-7">
        <div className="flex min-w-0 flex-col gap-3">
          <CampaignTitle campaign={campaign} canRename={canRename} onRename={onRename} />
          <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-muted">
            <CampaignStatusChip status={campaign.status} />
            <CampaignChannelWords channel={campaign.channel} />
            <span>
              Made <time dateTime={campaign.created_at}>{longDay(campaign.created_at.slice(0, 10))}</time>
              {campaign.archived_at ? (
                <>
                  , archived <time dateTime={campaign.archived_at}>{longDay(campaign.archived_at.slice(0, 10))}</time>
                </>
              ) : null}
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2 md:max-w-[420px] md:flex-none md:items-end">
          <div className="flex flex-wrap gap-2 md:justify-end">
            <Btn variant="sec" href={campaignMessagesHref(campaign.id)} className="max-w-full py-2 text-left whitespace-normal!">
              <MailCheck aria-hidden className="size-4" />
              See the messages sent in this campaign
            </Btn>
            {onArchive ? (
              <Btn variant="sec" onClick={onArchive}>
                <Archive aria-hidden className="size-4" />
                Archive campaign
              </Btn>
            ) : null}
          </div>
        </div>
      </section>

      {archived ? (
        <div ref={archivedNoteRef} tabIndex={-1} className="outline-none">
          <ArchivedNote />
        </div>
      ) : null}
      {problem ? (
        <Banner tone="danger" title="Not changed">
          {problem}
        </Banner>
      ) : null}
      {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}

      <FunnelBars funnel={campaign.funnel} />

      <BentoCard title="Companies in this campaign" description={companies.length === 0 ? undefined : memberCountWords(companies.length, truncated ? campaign.funnel.companies : companies.length)} bodyClassName="gap-3.5">
        {memberNotice || memberProblem ? (
          <div ref={memberNoticeRef} tabIndex={-1} className="outline-none">
            {memberProblem ? (
              <Banner tone="danger" title="Not removed">
                {memberProblem}
              </Banner>
            ) : memberNotice ? (
              <Banner tone={memberNotice.tone}>{memberNotice.text}</Banner>
            ) : null}
          </div>
        ) : null}
        {companies.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-sm leading-[1.55] text-ink">{archived ? "No company was in this campaign when it was archived." : "No company is in this campaign yet."}</p>
            {archived ? null : (
              <>
                <p className="m-0 text-sm leading-[1.55] text-ink-muted">
                  {onRemove ? "Tick companies on the Companies page and choose Add to campaign. Adding a company does not start research or write a message." : "A reviewer or admin can add companies from the Companies page."}
                </p>
                <Btn variant="sec" href="/companies">
                  Go to Companies
                </Btn>
              </>
            )}
          </div>
        ) : (
          <>
            <MembersTable rows={companies} onRemove={onRemove} removing={removing} />
            <MembersCards rows={companies} onRemove={onRemove} removing={removing} />
            {truncated ? <p className="m-0 text-[13px] leading-snug text-ink-muted">{TRUNCATED_NOTE}</p> : null}
          </>
        )}
      </BentoCard>
    </>
  );
}

/** A skeleton the shape of the page while the first answer loads. */
function DetailSkeleton() {
  return (
    <div role="status" aria-label="Loading campaign" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
        <div aria-hidden className="h-11 w-[40%] animate-pulse rounded-[10px] bg-surface-sunken" />
        <div aria-hidden className="h-6 w-[30%] animate-pulse rounded-[10px] bg-surface-sunken" />
      </div>
      <div className="flex flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
        <div aria-hidden className="h-[18px] w-[20%] animate-pulse rounded-[10px] bg-surface-sunken" />
        <div aria-hidden className="h-[180px] animate-pulse rounded-[10px] bg-surface-sunken" />
      </div>
    </div>
  );
}

/**
 * The campaign page (CR-015 phase C): the name (Reviewer and Admin can rename it here), the channel and status, the funnel as eight figures with a bar each, the
 * member companies with a Remove button, a link to the messages sent in this campaign and Archive campaign, which asks first and says it is final. An unknown
 * campaign says so. Server sentences are shown as they are. Nothing here starts research, writes a draft or sends a message.
 */
export function CampaignDetailView({ id }: { id: string }) {
  const { me } = useSession();
  const mayWrite = can(me?.roles, "review");
  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);
  const [notice, setNotice] = useState<DetailNotice | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [memberNotice, setMemberNotice] = useState<DetailNotice | null>(null);
  const [memberProblem, setMemberProblem] = useState<string | null>(null);
  const memberNoticeRef = useRef<HTMLDivElement>(null);
  const archivedNoteRef = useRef<HTMLDivElement>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const out = await campaignApi.get(id);
      if (ticket === latest.current) setDetail(out);
    } catch (e) {
      if (ticket === latest.current) setError({ message: e instanceof Error ? e.message : "Something went wrong.", notFound: e instanceof ApiClientError && e.status === 404 });
    }
  }, [id]);

  /** Read the campaign again after a change; a failed refresh keeps what is on screen. */
  const refresh = useCallback(async () => {
    try {
      setDetail(await campaignApi.get(id));
    } catch {
      /* keep the current view */
    }
  }, [id]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function rename(name: string) {
    const view = await campaignApi.update(id, { name });
    setDetail((d) => (d ? { ...d, campaign: view } : d));
    setProblem(null);
    setNotice({ tone: "ok", text: "The name was saved." });
  }

  async function remove(row: CampaignCompanyRow) {
    setRemoving(row.company_id);
    setMemberProblem(null);
    setMemberNotice(null);
    try {
      await campaignApi.removeCompany(id, row.company_id);
      await refresh();
      setMemberNotice({ tone: "ok", text: `${row.name} was removed from this campaign. A message already sent keeps naming it.` });
    } catch (e) {
      setMemberProblem(e instanceof Error && e.message ? e.message : "That company could not be removed. Nothing was changed.");
      await refresh(); // the campaign may have changed under your feet: show what is really there
    } finally {
      setRemoving(null);
      // The row (and the button that was pressed) is gone: the focus moves to the line that says what happened.
      setTimeout(() => memberNoticeRef.current?.focus(), 0);
    }
  }

  async function archive() {
    setArchiveBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      await campaignApi.update(id, { status: "ARCHIVED" });
      setArchiveOpen(false);
      await refresh();
      // The archived note that now heads the page says what happened; the focus goes to it because the Archive button is gone.
      setTimeout(() => archivedNoteRef.current?.focus(), 50);
    } catch (e) {
      setArchiveOpen(false);
      setProblem(e instanceof Error && e.message ? e.message : "The campaign could not be archived. Nothing was changed.");
      await refresh();
    } finally {
      setArchiveBusy(false);
    }
  }

  const manage = detail?.campaign.can_manage === true;

  return (
    <FadeIn>
      <div className="flex flex-col gap-4">
        <Link href="/campaigns" className="-mb-1.5 inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-link underline underline-offset-[3px]">
          <ArrowLeft aria-hidden className="size-4" />
          Back to campaigns
        </Link>
        {error ? (
          <div className="flex min-h-[366px] items-center justify-center">
            <ErrorBox title={error.notFound ? "Campaign not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
          </div>
        ) : !detail ? (
          <DetailSkeleton />
        ) : (
          <>
            {!mayWrite ? (
              <Banner tone="info" title="View only">
                You can read this campaign here. Only a reviewer or admin can rename it, remove a company or archive it.
              </Banner>
            ) : null}
            <CampaignDetailBody
              detail={detail}
              canRename={mayWrite}
              onRename={rename}
              onArchive={manage ? () => setArchiveOpen(true) : null}
              onRemove={manage ? (row) => void remove(row) : null}
              removing={removing}
              notice={notice}
              problem={problem}
              memberNotice={memberNotice}
              memberProblem={memberProblem}
              memberNoticeRef={memberNoticeRef}
              archivedNoteRef={archivedNoteRef}
            />
          </>
        )}
      </div>

      <ConfirmDialog open={archiveOpen} title={`Archive ${detail?.campaign.name ?? "this campaign"}?`} confirmLabel="Archive campaign" busy={archiveBusy} onCancel={() => setArchiveOpen(false)} onConfirm={() => void archive()}>
        {ARCHIVE_CONFIRM_TEXT}
      </ConfirmDialog>
    </FadeIn>
  );
}
