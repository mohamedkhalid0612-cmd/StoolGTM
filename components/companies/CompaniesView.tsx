"use client";

import { Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FolderPlus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CompanyList, CompanySummary } from "@/lib/contracts/company";
import { CompanyStatus } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { idsToAdd, selectedWords, tickPage, tickState, toggleTick, type TickState } from "@/lib/ui/campaign";
import { companiesHref, parseCompaniesParams } from "@/lib/ui/companies-cr012";
import { can } from "@/lib/ui/permissions";
import { AddCompaniesLink } from "@/components/shell/AddCompaniesLink";
import { useSession } from "@/components/shell/SessionProvider";
import { AddToCampaignDialog } from "@/components/campaigns/AddToCampaignDialog";
import { ResearchBadge } from "@/components/research/ResearchBadge";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { STATUS_INFO, StatusBadge } from "@/components/ui/StatusBadge";
import { Btn } from "./Btn";
import { CompanyStatusSummary } from "./CompanyStatusSummary";

const PAGE_SIZE = 25;

const INPUT =
  "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] placeholder:text-ink-muted";
const LABEL = "text-[13px] font-semibold text-ink";
const NAME_LINK = "relative font-semibold text-link underline underline-offset-[3px] after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

/** The status chips of a row: the status, and the hold reason when the company is held. */
function StatusChips({ c }: { c: CompanySummary }) {
  return (
    <div className="flex flex-wrap gap-x-1.5 gap-y-5">
      <StatusBadge status={c.status} />
      {c.hold_reason ? <HoldReasonBadge reason={c.hold_reason} /> : null}
    </div>
  );
}

const NotGiven = () => <span className="text-ink-muted">Not given</span>;

/**
 * Ticking companies on this page (CR-015 phase C, for a Reviewer or Admin): a box in front of each row, and "Select all companies on this page" in the table head.
 * The selection is this page only, so a new page, search or status starts a new one. `state` is none, some or all of the page ticked.
 */
export interface Ticks {
  selected: ReadonlySet<string>;
  state: TickState;
  onToggle: (id: string) => void;
  onPage: (on: boolean) => void;
}

/** A native checkbox in a 44 px target. The header one is "mixed" while only some of the page is ticked. */
export function TickBox({ label, checked, mixed, onChange }: { label: string; checked: boolean; mixed?: boolean; onChange: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = !!mixed;
  }, [mixed]);
  return (
    <label className="inline-flex size-11 cursor-pointer items-center justify-center">
      <input ref={box} type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-[18px] cursor-pointer accent-brand" />
    </label>
  );
}

export function TableRows({ companies, ticks }: { companies: CompanySummary[]; ticks?: Ticks }) {
  return (
    <div role="region" aria-label="Companies" tabIndex={0} className="relative overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] max-md:hidden">
      <table className="w-full min-w-[54rem] border-collapse text-[13.5px]">
        <caption className="sr-only">Companies with their domain, country, size and status</caption>
        <thead>
          <tr className="bg-surface-sunken text-xs font-semibold whitespace-nowrap text-ink-muted">
            {ticks ? (
              <th scope="col" className="w-11 py-0 pr-0 pl-1.5 text-left font-semibold">
                <TickBox label="Select all companies on this page" checked={ticks.state === "all"} mixed={ticks.state === "some"} onChange={ticks.onPage} />
              </th>
            ) : null}
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Company</th>
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Domain</th>
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Country</th>
            <th scope="col" className="px-3.5 py-3 text-right font-semibold">Employees</th>
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Status</th>
            <th scope="col" className="px-3.5 py-3 text-left font-semibold">Research</th>
          </tr>
        </thead>
        <tbody>
          {companies.map((c) => (
            <tr key={c.id} className="border-t border-line align-top leading-6">
              {ticks ? (
                <td className="w-11 py-0.5 pr-0 pl-1.5">
                  <TickBox label={`Select ${c.name}`} checked={ticks.selected.has(c.id)} onChange={() => ticks.onToggle(c.id)} />
                </td>
              ) : null}
              <th scope="row" className="min-w-[220px] px-3.5 py-3 text-left font-normal text-ink">
                <Link href={`/companies/${encodeURIComponent(c.id)}`} className={NAME_LINK}>
                  {c.name}
                </Link>
                {c.possible_duplicate_of ? <span className="mt-[3px] block text-xs leading-snug font-normal text-ink-muted">Possible duplicate: please check</span> : null}
              </th>
              <td className="px-3.5 py-3">{c.domain}</td>
              <td className="px-3.5 py-3">{c.country}</td>
              <td className="px-3.5 py-3 text-right tabular-nums">{c.employees ?? <NotGiven />}</td>
              <td className="px-3.5 py-3">
                <StatusChips c={c} />
              </td>
              <td className="px-3.5 py-3">
                <ResearchBadge status={c.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phone cards (Companies choice P1): name, domain, then Status, Research, Country and Employees in a two-column grid. */
export function CardRows({ companies, ticks }: { companies: CompanySummary[]; ticks?: Ticks }) {
  return (
    <ul aria-label="Companies" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
      {ticks ? (
        <li className="-mb-1 flex items-center gap-1 rounded-card bg-surface pr-4 shadow-card">
          <TickBox label="Select all companies on this page" checked={ticks.state === "all"} mixed={ticks.state === "some"} onChange={ticks.onPage} />
          <span className="text-sm font-semibold text-ink">Select all on this page</span>
        </li>
      ) : null}
      {companies.map((c) => (
        <li key={c.id}>
          <article className="flex flex-col gap-1.5 rounded-card bg-surface p-5 shadow-card">
            <div className="flex items-center gap-1">
              {ticks ? <TickBox label={`Select ${c.name}`} checked={ticks.selected.has(c.id)} onChange={() => ticks.onToggle(c.id)} /> : null}
              <Link href={`/companies/${encodeURIComponent(c.id)}`} className={`inline-flex min-h-11 items-center text-[15.5px] font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere] ${ticks ? "" : "self-start"}`}>
                {c.name}
              </Link>
            </div>
            {c.possible_duplicate_of ? <span className="-mt-2 block text-xs leading-snug text-ink-muted">Possible duplicate: please check</span> : null}
            <span className="block text-[13.5px] text-ink-muted [overflow-wrap:anywhere]">{c.domain}</span>
            <dl className="m-0 mt-1 grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Status</dt>
                <dd className="m-0 text-sm font-medium">
                  <StatusChips c={c} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Research</dt>
                <dd className="m-0 text-sm font-medium">
                  <ResearchBadge status={c.status} />
                </dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Country</dt>
                <dd className="m-0 text-sm font-medium">{c.country}</dd>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[12.5px] text-ink-muted">Employees</dt>
                <dd className="m-0 text-sm font-medium">{c.employees ?? <NotGiven />}</dd>
              </div>
            </dl>
          </article>
        </li>
      ))}
    </ul>
  );
}

/** The bar that appears while companies are ticked: how many, Add to campaign and Clear selection. It stays in view at the bottom while the list is on screen. */
export function SelectionBar({ count, onAdd, onClear }: { count: number; onAdd: () => void; onClear: () => void }) {
  return (
    <div role="region" aria-label="Selected companies" className="sticky bottom-3 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-brand px-4 py-2.5 text-on-brand shadow-lift">
      <p role="status" className="m-0 text-sm font-semibold">
        {selectedWords(count)}
      </p>
      <div className="flex flex-wrap gap-2 max-md:w-full max-md:flex-nowrap max-md:[&>*]:flex-1">
        <Btn variant="sec" size="sm" onClick={onAdd}>
          <FolderPlus aria-hidden className="size-4" />
          Add to campaign
        </Btn>
        <Btn variant="sec" size="sm" onClick={onClear}>
          Clear selection
        </Btn>
      </div>
    </div>
  );
}

function RowsSkeleton() {
  return (
    <div role="status" aria-label="Loading companies" className="flex flex-col gap-3">
      <div aria-hidden className="h-4 w-[130px] animate-pulse rounded-[10px] bg-surface-sunken" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} aria-hidden className="h-11 animate-pulse rounded-[10px] bg-surface-sunken" />
      ))}
    </div>
  );
}

function Empty({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
      <h2 className="m-0 text-base leading-snug font-bold text-ink">{title}</h2>
      <p className="m-0 text-sm text-pretty text-ink-muted">{children}</p>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

function CompaniesBody() {
  const router = useRouter();
  const search = useSearchParams();
  const { me } = useSession();
  const { status, q, page } = parseCompaniesParams(search);
  const [data, setData] = useState<CompanyList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const statusId = useId();
  const searchId = useId();
  const canImport = can(me?.roles, "import");
  // Reviewer and Admin can add companies to a campaign: only they get tick boxes. A Researcher sees none.
  const canTick = can(me?.roles, "review");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);

  const go = useCallback((next: { status?: CompanyStatus | ""; q?: string; page?: number }) => router.push(companiesHref({ status, q, page: 1, ...next }), { scroll: false }), [router, status, q]);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.listCompanies({ status: status || undefined, q, page, page_size: PAGE_SIZE });
      if (ticket === latest.current) {
        setData(result);
        setSelected(new Set()); // the selection is this page only: a new page, search or status starts a new one
      }
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [status, q, page]);

  useEffect(() => {
    // Fetch when the address changes; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const pageIds = data ? data.companies.map((c) => c.id) : [];
  const ticks: Ticks | undefined = canTick && data
    ? {
        selected,
        state: tickState(pageIds, selected),
        onToggle: (id) => setSelected((s) => toggleTick(s, id)),
        onPage: (on) => setSelected(tickPage(pageIds, on)),
      }
    : undefined;
  const names = Object.fromEntries((data?.companies ?? []).map((c) => [c.id, c.name]));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const filtered = status !== "" || q !== "";
  const nothingAtAll = !!data && data.total === 0 && !filtered;
  // Reviewers cannot add companies: with nothing to list they see the empty card alone (choice E1).
  const emptyOnly = nothingAtAll && !canImport;

  return (
    <>
      <BentoGrid>
        <BentoCell>
          <CompanyStatusSummary selected={status} onSelect={(s) => go({ status: s })} />
        </BentoCell>
        <BentoCell>
          <div className="flex min-w-0 flex-1 flex-col gap-4 md:rounded-card md:bg-surface md:p-6 md:shadow-card" aria-busy={loading || undefined}>
            {emptyOnly ? null : (
              <form
                key={q}
                role="search"
                aria-label="Filter companies"
                onSubmit={(e) => {
                  e.preventDefault();
                  const draft = new FormData(e.currentTarget).get("q");
                  go({ q: typeof draft === "string" ? draft.trim() : "" });
                }}
                className="flex flex-col items-stretch gap-3 max-md:rounded-card max-md:bg-surface max-md:p-5 max-md:shadow-card md:flex-row md:flex-wrap md:items-end"
              >
                <div className="flex flex-col gap-1.5 md:w-[380px]">
                  <label htmlFor={searchId} className={LABEL}>
                    Search by name or domain
                  </label>
                  <input id={searchId} name="q" type="search" defaultValue={q} autoComplete="off" className={INPUT} />
                </div>
                <div className="flex flex-col gap-1.5 md:w-60">
                  <label htmlFor={statusId} className={LABEL}>
                    Status
                  </label>
                  <select id={statusId} value={status} onChange={(e) => go({ status: e.target.value as CompanyStatus | "" })} className={`${INPUT} bg-surface-sunken`}>
                    <option value="">All statuses</option>
                    {CompanyStatus.options.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_INFO[s].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2 max-md:[&>*]:flex-1">
                  <Btn type="submit">Search</Btn>
                  {filtered ? <Btn variant="ghost" onClick={() => router.push("/companies", { scroll: false })}>Clear filters</Btn> : null}
                </div>
              </form>
            )}
            {emptyOnly ? null : <div aria-hidden className="-mx-6 h-px bg-line max-md:hidden" />}

            {error ? (
              <ErrorBox className="mx-auto" message={error} onRetry={() => void load()} />
            ) : !data ? (
              <RowsSkeleton />
            ) : data.total === 0 ? (
              filtered ? (
                <Empty title="No companies match">Try a different search or choose another status.</Empty>
              ) : canImport ? (
                <Empty title="No companies yet" action={<Btn variant="pri" href="/import">Import your first list</Btn>}>
                  Companies appear here after you import a CSV file or add one by hand.
                </Empty>
              ) : (
                <div className="rounded-card bg-surface p-5 shadow-card md:p-0 md:shadow-none">
                  <Empty title="No companies yet">Companies appear here after an admin or researcher imports a CSV file or adds one by hand.</Empty>
                </div>
              )
            ) : (
              <>
                <p role="status" className="m-0 text-[13.5px] text-ink-muted">
                  {data.total.toLocaleString("en-GB")} {data.total === 1 ? "company" : "companies"}
                  {loading ? " · updating…" : ""}
                </p>
                <TableRows companies={data.companies} ticks={ticks} />
                <CardRows companies={data.companies} ticks={ticks} />
                {ticks && selected.size > 0 ? <SelectionBar count={selected.size} onAdd={() => setAdding(true)} onClear={() => setSelected(new Set())} /> : null}
                <nav aria-label="Pages" className="grid grid-cols-2 gap-2 md:flex md:items-center md:justify-between md:gap-3">
                  <p className="col-span-2 m-0 text-center text-[13.5px] text-ink-muted md:order-2 md:col-span-1">
                    Page {data.page} of {pages}
                  </p>
                  <Btn className="md:order-1" disabled={page <= 1 || loading} onClick={() => go({ page: page - 1 })}>
                    <ChevronLeft aria-hidden className="size-4" />
                    Previous page
                  </Btn>
                  <Btn className="md:order-3" disabled={page >= pages || loading} onClick={() => go({ page: page + 1 })}>
                    Next page
                    <ChevronRight aria-hidden className="size-4" />
                  </Btn>
                </nav>
              </>
            )}
          </div>
        </BentoCell>
      </BentoGrid>
      {canTick ? (
        <AddToCampaignDialog
          open={adding}
          companyIds={idsToAdd(selected)}
          names={names}
          onClose={(result) => {
            setAdding(false);
            if (result) setSelected(new Set());
          }}
        />
      ) : null}
    </>
  );
}

/** Companies list: the status card, then search, status list, table (cards on phones) and paging (CR-012 Companies board). */
export function CompaniesView() {
  return (
    <FadeIn>
      <PageHeader
        title="Companies"
        description="Every company that passed the import checks, and the ones the checks stopped. Open a company to see where it came from and why it has its status."
        action={<AddCompaniesLink />}
      />
      <Suspense fallback={<RowsSkeleton />}>
        <CompaniesBody />
      </Suspense>
    </FadeIn>
  );
}
