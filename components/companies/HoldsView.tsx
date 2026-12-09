"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bot, Search, UserRound } from "lucide-react";
import type { CompanyList, CompanySummary } from "@/lib/contracts/company";
import { FINAL_BLOCKING_STATUSES, type HoldReason } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { HOLD_SWATCH, type Swatch } from "@/lib/ui/chart-palette";
import { heldByLine, holdReasonCounts, HOLD_REASON_ORDER, sortHeldNewestFirst } from "@/lib/ui/companies-cr012";
import { cx } from "@/lib/ui/cx";
import { can } from "@/lib/ui/permissions";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { HOLD_REASON_INFO, HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { Banner } from "./Banner";
import { Btn } from "./Btn";

const PAGE_SIZE = 100;
const SEARCH_SIZE = 10;

const RESEARCH_RUNNING = "Research is running for this company. Try again when it finishes.";
const NO_REASON_SWATCH: Swatch = { className: "pat-solid [--sw:var(--p-chart-5)]", pattern: "solid", words: "solid grey" };

/** The line under each reason tile (Holds board, reason card). */
const REASON_NOTE: Record<HoldReason, string> = {
  PERSONAL_DATA_RISK: "Automatic: a free-mail contact or a sole-trader note",
  REGION_RULES_UNKNOWN: "Automatic: contact rules for the country not known yet",
  MANUAL: "Placed by a reviewer or admin",
};

type Loaded = { companies: CompanySummary[]; total: number; page: number };
type Message = { tone: "ok" | "danger"; text: string };

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const NAME_LINK = "relative self-start text-[15px] font-semibold text-link underline underline-offset-[3px] after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

/** The "On hold" number card. */
function CountCard({ total, failed }: { total: number | null; failed: boolean }) {
  return (
    <BentoCard title="On hold" busy={total === null && !failed}>
      <div className="flex flex-col gap-1.5">
        <KpiLine>
          {total === null && !failed ? <div aria-hidden className="h-14 w-[38%] min-w-24 animate-pulse rounded-[10px] bg-surface-sunken" /> : <KpiValue value={total} />}
        </KpiLine>
        {total === null && !failed ? (
          <div aria-hidden className="h-3.5 w-[70%] animate-pulse rounded-[10px] bg-surface-sunken" />
        ) : failed ? (
          <span className="text-sm text-ink-muted">
            Could not load.<span className="sr-only"> Count unavailable</span>
          </span>
        ) : (
          <span className="text-sm text-ink-muted">companies waiting for a person to decide</span>
        )}
      </div>
      <p className="m-0 mt-auto text-xs text-ink-muted">Nothing runs for a held company until someone releases it.</p>
    </BentoCard>
  );
}

/** The "On hold, by reason" card: a hatched bar, one tile per reason (zero counts kept) and "Show as table". */
function ReasonCard({ list, total, loading, failed }: { list: CompanySummary[]; total: number; loading: boolean; failed: boolean }) {
  const { byReason, none } = holdReasonCounts(list);
  const tiles = [
    ...HOLD_REASON_ORDER.map((r) => ({ key: r as string, label: HOLD_REASON_INFO[r].label, note: REASON_NOTE[r], count: byReason[r], swatch: HOLD_SWATCH[r] })),
    ...(none > 0 ? [{ key: "none", label: "No reason recorded", note: "The hold has no reason saved", count: none, swatch: NO_REASON_SWATCH }] : []),
  ];
  const counted = tiles.reduce((n, t) => n + t.count, 0);
  const partial = !loading && !failed && list.length < total;
  const dash = loading || failed;
  return (
    <BentoCard title="On hold, by reason" busy={loading}>
      {dash ? (
        <div aria-hidden className={cx("h-[18px] rounded-full", loading ? "animate-pulse bg-surface-sunken" : "bg-surface-sunken")} />
      ) : counted > 0 ? (
        <StackedBar
          parts={tiles}
          label={`${counted.toLocaleString("en-GB")} on hold, by reason`}
          summary={`${counted.toLocaleString("en-GB")} on hold, by reason: ${tiles.filter((t) => t.count > 0).map((t) => `${t.count.toLocaleString("en-GB")} ${t.label}`).join(", ")}.`}
          legend={false}
        />
      ) : (
        <div aria-hidden className="h-[18px] rounded-full bg-surface-sunken" />
      )}
      <div className={cx("grid grid-cols-1 gap-2.5", tiles.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2 xl:grid-cols-4")}>
        {tiles.map((t) =>
          loading ? (
            <div key={t.key} aria-hidden className="h-[92px] animate-pulse rounded-2xl bg-surface-sunken" />
          ) : (
            <div key={t.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-2xl bg-surface-sunken px-3.5 py-3 md:flex md:flex-col md:items-stretch md:gap-1 md:px-4 md:py-3.5">
              <span className="inline-flex items-center gap-[7px] text-[13px] font-semibold text-ink-muted [grid-column:1] [grid-row:1] md:text-[12.5px] md:leading-[normal] md:font-medium">
                <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-ink)_18%,transparent)]", t.swatch.className)} />
                {t.label}
              </span>
              <b className="text-[1.375rem] leading-tight font-bold tracking-[-0.03em] text-ink tabular-nums [grid-column:2] [grid-row:1/span_2] md:text-[26px] md:leading-[1.1] md:font-medium md:tracking-[-0.02em] md:[grid-column:auto] md:[grid-row:auto]">
                {failed ? (
                  <>
                    –<span className="sr-only">Count unavailable</span>
                  </>
                ) : (
                  t.count.toLocaleString("en-GB")
                )}
              </b>
              {failed ? null : <span className="text-[12.5px] leading-snug text-ink-muted [grid-column:1] [grid-row:2] md:text-xs md:leading-[normal]">{t.note}</span>}
            </div>
          ),
        )}
      </div>
      {partial ? (
        <p className="m-0 text-[12.5px] text-ink-muted">
          Counts the {list.length.toLocaleString("en-GB")} companies loaded so far, of {total.toLocaleString("en-GB")} on hold.
        </p>
      ) : null}
      {dash ? null : (
        <ChartTable
          caption="On hold, by reason"
          columns={[
            { key: "label", header: "Reason" },
            { key: "count", header: "Companies", numeric: true },
          ]}
          rows={tiles.map((t) => ({ label: t.label, count: t.count }))}
        />
      )}
    </BentoCard>
  );
}

/** One held company: name, domain and country, the reason, who held it and when, and "Release hold" (Holds choices 2, 3 and 14). */
function HeldRow({ c, canAct, onRelease }: { c: CompanySummary; canAct: boolean; onRelease: (c: CompanySummary) => void }) {
  const automatic = c.open_hold?.placed_by === "automatic";
  const WhoIcon = automatic ? Bot : UserRound;
  return (
    <li className={cx("flex flex-col items-stretch gap-2 border-t border-line py-3.5 first:border-t-0 first:pt-0.5 md:grid md:items-center md:gap-4 md:py-3", canAct ? "md:grid-cols-[minmax(0,1.6fr)_172px_minmax(0,1fr)_auto]" : "md:grid-cols-[minmax(0,1.6fr)_172px_minmax(0,1fr)]")}>
      <div className="flex min-w-0 flex-col gap-0.5 leading-[normal]">
        <Link href={`/companies/${encodeURIComponent(c.id)}`} className={NAME_LINK}>
          {c.name}
        </Link>
        <span className="text-[13px] text-ink-muted [overflow-wrap:anywhere]">
          {c.domain} · {c.country}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 md:contents">
        <span className="inline-flex min-h-11 items-center">{c.hold_reason ? <HoldReasonBadge reason={c.hold_reason} /> : <StatusBadge status="ON_HOLD" />}</span>
        <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-muted">
          <WhoIcon aria-hidden className="size-3.5 shrink-0" />
          {heldByLine(c.open_hold)}
        </span>
      </div>
      {canAct ? (
        <Btn full className="md:w-auto" onClick={() => onRelease(c)}>
          Release hold<span className="sr-only"> on {c.name}</span>
        </Btn>
      ) : null}
    </li>
  );
}

function PlaceHoldCard({ onPlaced }: { onPlaced: (c: CompanySummary) => void }) {
  const [draft, setDraft] = useState("");
  const [results, setResults] = useState<CompanyList | null>(null);
  const [searching, setSearching] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const searchId = useId();
  const whyId = useId();

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return setMessage({ tone: "danger", text: "Type part of a company name or domain to search." });
    setSearching(true);
    setMessage(null);
    try {
      setResults(await api.listCompanies({ q: draft, page_size: SEARCH_SIZE }));
    } catch (err) {
      setMessage({ tone: "danger", text: err instanceof Error ? err.message : "The search did not work. Please try again." });
    } finally {
      setSearching(false);
    }
  }

  async function place(c: CompanySummary) {
    setPlacing(c.id);
    setMessage(null);
    try {
      const updated = await api.placeHold(c.id);
      const now = new Date().toISOString();
      const held = { ...c, status: updated.status, hold_reason: updated.hold_reason, open_hold: { placed_by: "you" as const, placed_at: now } };
      setResults((r) => (r ? { ...r, companies: r.companies.map((x) => (x.id === c.id ? held : x)) } : r));
      setMessage({ tone: "ok", text: `${c.name} is on hold.` });
      onPlaced(held);
    } catch (err) {
      setMessage({ tone: "danger", text: err instanceof Error ? err.message : "The hold was not placed." });
    } finally {
      setPlacing(null);
    }
  }

  const rows = results?.companies ?? [];
  return (
    <BentoCard title="Place a hold" description="Find the company, then hold it. Nothing runs for a held company until someone releases it.">
      <form role="search" aria-label="Find a company to hold" onSubmit={search} noValidate className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={searchId} className="text-[13px] leading-[normal] font-semibold text-ink">
            Company name or domain
          </label>
          <input id={searchId} type="search" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" className={INPUT} />
        </div>
        <Btn type="submit" loading={searching}>
          <Search aria-hidden className="size-4" />
          Find
        </Btn>
      </form>
      {message ? <Banner tone={message.tone}>{message.text}</Banner> : null}
      {results === null ? null : rows.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-muted">No company matches that search.</p>
      ) : (
        <>
          <ul className="m-0 list-none rounded-2xl p-0 shadow-[inset_0_0_0_1px_var(--p-line)]">
            {rows.map((c) => {
              const stopped = FINAL_BLOCKING_STATUSES.includes(c.status);
              const running = c.status === "RESEARCHING";
              return (
                <li key={c.id} className="flex flex-col gap-1.5 border-t border-line px-3.5 py-3 first:border-t-0">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <b className="text-[14.5px] font-semibold [overflow-wrap:anywhere]">{c.name}</b>
                    <span className="text-[13px] text-ink-muted [overflow-wrap:anywhere]">{c.domain}</span>
                  </div>
                  <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
                    <StatusBadge status={c.status} />
                    {c.status === "ON_HOLD" ? (
                      <span className="text-[13px] text-ink-muted">Already on hold</span>
                    ) : stopped ? (
                      <span className="text-[13px] text-ink-muted">Already stopped</span>
                    ) : (
                      <Btn
                        size="sm"
                        loading={placing === c.id}
                        aria-disabled={running || undefined}
                        aria-describedby={running ? `${whyId}-${c.id}` : undefined}
                        onClick={() => {
                          if (!running) void place(c);
                        }}
                      >
                        Place hold<span className="sr-only"> on {c.name}</span>
                      </Btn>
                    )}
                  </div>
                  {running ? (
                    <p id={`${whyId}-${c.id}`} className="m-0 text-[13px] leading-snug text-ink-muted">
                      {RESEARCH_RUNNING}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {results.total > rows.length ? <p className="m-0 text-[13px] text-ink-muted">Showing the first {SEARCH_SIZE} matches. Type more of the name to narrow the search.</p> : null}
        </>
      )}
    </BentoCard>
  );
}

/** Holds: companies waiting for a person, with release; and a way to place a manual hold (FR-SUP-4). Admin and reviewer act. */
export function HoldsView() {
  const { me } = useSession();
  const canAct = can(me?.roles, "review");
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [pending, setPending] = useState<CompanySummary | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [notice, setNotice] = useState<Message | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const r = await api.listCompanies({ status: "ON_HOLD", page_size: PAGE_SIZE });
      if (ticket === latest.current) setData({ companies: r.companies, total: r.total, page: 1 });
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function showMore() {
    if (!data) return;
    setMore(true);
    try {
      const r = await api.listCompanies({ status: "ON_HOLD", page: data.page + 1, page_size: PAGE_SIZE });
      setData((d) => (d ? { companies: [...d.companies, ...r.companies.filter((c) => !d.companies.some((x) => x.id === c.id))], total: r.total, page: d.page + 1 } : d));
    } catch (e) {
      setNotice({ tone: "danger", text: e instanceof Error ? e.message : "More companies could not be loaded." });
    } finally {
      setMore(false);
    }
  }

  async function release() {
    if (!pending) return;
    setReleasing(true);
    try {
      await api.releaseHold(pending.id);
      setData((d) => (d ? { ...d, companies: d.companies.filter((c) => c.id !== pending.id), total: Math.max(0, d.total - 1) } : d));
      setNotice({ tone: "ok", text: `Hold released on ${pending.name}.` });
    } catch (e) {
      setNotice({ tone: "danger", text: e instanceof Error ? e.message : "The hold was not released." });
    } finally {
      setReleasing(false);
      setPending(null);
    }
  }

  // Newest hold first, sorted here because the server lists by the date a company was added.
  const held = useMemo(() => sortHeldNewestFirst(data?.companies ?? []), [data]);
  const loading = data === null && error === null;
  const total = data?.total ?? null;

  return (
    <FadeIn>
      <PageHeader
        title="Holds"
        description="Companies waiting for a person to decide. Some are held automatically (a free-mail contact, a sole trader, or a country we do not know the rules for); others are held by hand."
      />
      <BentoGrid>
        <BentoCell span={{ xl: 4 }}>
          <CountCard total={total} failed={error !== null} />
        </BentoCell>
        <BentoCell span={{ xl: 8 }}>
          <ReasonCard list={held} total={total ?? 0} loading={loading} failed={error !== null} />
        </BentoCell>
        {!canAct ? (
          <BentoCell>
            <Banner tone="info" title="Reviewers and admins manage holds">
              You can see what is on hold. Ask a reviewer or admin to release or place a hold.
            </Banner>
          </BentoCell>
        ) : null}
        {notice ? (
          <BentoCell>
            <Banner tone={notice.tone}>{notice.text}</Banner>
          </BentoCell>
        ) : null}
        <BentoCell span={{ xl: canAct ? 8 : 12 }}>
          <BentoCard title={`On hold now${total !== null && !error ? ` (${total.toLocaleString("en-GB")})` : ""}`} busy={loading}>
            {error ? (
              <ErrorBox className="mx-auto" message={error} onRetry={() => void load()} />
            ) : data === null ? (
              <div role="status" aria-label="Loading holds" className="flex flex-col gap-3">
                <div aria-hidden className="h-[76px] animate-pulse rounded-[10px] bg-surface-sunken" />
                <div aria-hidden className="h-[76px] animate-pulse rounded-[10px] bg-surface-sunken" />
              </div>
            ) : held.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
                <h3 className="m-0 text-base leading-snug font-bold text-ink">Nothing is on hold</h3>
                <p className="m-0 text-sm text-pretty text-ink-muted">Companies that need a check appear here, with the reason.</p>
              </div>
            ) : (
              <>
                <ul className="m-0 flex list-none flex-col p-0">
                  {held.map((c) => (
                    <HeldRow key={c.id} c={c} canAct={canAct} onRelease={setPending} />
                  ))}
                </ul>
                {data.companies.length < data.total ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="m-0 text-[13px] text-ink-muted">
                      Showing {data.companies.length.toLocaleString("en-GB")} of {data.total.toLocaleString("en-GB")}.
                    </p>
                    <Btn loading={more} onClick={() => void showMore()}>
                      Show more
                    </Btn>
                  </div>
                ) : null}
              </>
            )}
          </BentoCard>
        </BentoCell>
        {canAct ? (
          <BentoCell span={{ xl: 4 }}>
            <PlaceHoldCard
              onPlaced={(c) => {
                setData((d) => (d && !d.companies.some((x) => x.id === c.id) ? { ...d, companies: [c, ...d.companies], total: d.total + 1 } : d));
              }}
            />
          </BentoCell>
        ) : null}
      </BentoGrid>
      <ConfirmDialog
        open={pending !== null}
        title={`Release the hold on ${pending?.name ?? "this company"}?`}
        confirmLabel="Release hold"
        confirmVariant="primary"
        busy={releasing}
        onConfirm={() => void release()}
        onCancel={() => setPending(null)}
      >
        The company goes back to the status it had before the hold, or to Imported if it was held automatically or was queued for research. The release is recorded with your name.
      </ConfirmDialog>
    </FadeIn>
  );
}
