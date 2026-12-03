"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Search } from "lucide-react";
import type { CompanyList } from "@/lib/contracts/company";
import { CompanyStatus } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { ResearchBadge } from "@/components/research/ResearchBadge";
import { HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { STATUS_INFO, StatusBadge } from "@/components/ui/StatusBadge";
import { CompanyStatusSummary } from "./CompanyStatusSummary";

const PAGE_SIZE = 25;

/** Companies list: status filter, search by name or domain, and paging (FR-IMP, PRD 6.4). */
export function CompaniesView() {
  const [status, setStatus] = useState<CompanyStatus | "">("");
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CompanyList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const statusId = useId();
  const searchId = useId();

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.listCompanies({ status: status || undefined, q, page, page_size: PAGE_SIZE });
      if (ticket === latest.current) setData(result);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [status, q, page]);

  useEffect(() => {
    // Fetch when the filters change; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const filtered = status !== "" || q !== "";

  return (
    <FadeIn>
      <PageHeader
        title="Companies"
        description="Every company that passed the import checks, and the ones the checks stopped. Open a company to see where it came from and why it has its status."
        action={
          <Link href="/import" className="inline-flex min-h-11 items-center rounded-full border border-primary bg-primary px-5 text-sm font-medium text-white no-underline hover:bg-secondary">
            Import companies
          </Link>
        }
      />
      <CompanyStatusSummary
        selected={status}
        onSelect={(s) => {
          setStatus(s);
          setPage(1);
        }}
      />
      <form
        role="search"
        aria-label="Filter companies"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setPage(1);
        }}
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        <div className="w-full min-w-0 space-y-1.5 sm:max-w-sm sm:flex-1">
          <label htmlFor={searchId} className="block text-sm font-medium text-ink">
            Search by name or domain
          </label>
          <input
            id={searchId}
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            autoComplete="off"
            className="block min-h-11 w-full rounded-control border border-muted bg-card px-3 text-base text-ink"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={statusId} className="block text-sm font-medium text-ink">
            Status
          </label>
          <select
            id={statusId}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as CompanyStatus | "");
              setPage(1);
            }}
            className="block min-h-11 rounded-control border border-muted bg-card px-3 text-base text-ink"
          >
            <option value="">All statuses</option>
            {CompanyStatus.options.map((s) => (
              <option key={s} value={s}>
                {STATUS_INFO[s].label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="secondary">
          <Search aria-hidden className="size-4" />
          Search
        </Button>
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setStatus("");
              setDraftQ("");
              setQ("");
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </form>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <div role="status" aria-label="Loading companies" className="space-y-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : data.companies.length === 0 ? (
        filtered ? (
          <EmptyState icon={Search} title="No companies match">
            Try a different search or choose another status.
          </EmptyState>
        ) : (
          <EmptyState
            icon={Building2}
            title="No companies yet"
            action={
              <Link href="/import" className="inline-flex min-h-11 items-center rounded-full border border-primary bg-primary px-5 text-sm font-medium text-white no-underline hover:bg-secondary">
                Import your first list
              </Link>
            }
          >
            Companies appear here after you import a CSV file or add one by hand.
          </EmptyState>
        )
      ) : (
        <Card className="space-y-4 p-0!" aria-busy={loading || undefined}>
          <p role="status" className="px-5 pt-5 text-sm text-muted-aa">
            {data.total.toLocaleString("en-GB")} {data.total === 1 ? "company" : "companies"}
            {loading ? " · updating…" : ""}
          </p>
          <div tabIndex={0} role="region" aria-label="Companies" className="relative overflow-x-auto">
            <table className="w-full min-w-[54rem] border-collapse text-left text-sm">
              <caption className="sr-only">Companies with their domain, country, size and status</caption>
              <thead className="bg-background whitespace-nowrap text-ink">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Company</th>
                  <th scope="col" className="px-4 py-2 font-medium">Domain</th>
                  <th scope="col" className="px-4 py-2 font-medium">Country</th>
                  <th scope="col" className="px-4 py-2 font-medium">Employees</th>
                  <th scope="col" className="px-4 py-2 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2 font-medium">Research</th>
                </tr>
              </thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.id} className="border-t border-line align-top">
                    <th scope="row" className="px-4 py-3 font-medium">
                      <Link href={`/companies/${encodeURIComponent(c.id)}`} className="text-secondary underline">
                        {c.name}
                      </Link>
                      {c.possible_duplicate_of ? <span className="mt-1 block text-xs font-normal text-muted-aa">Possible duplicate: please check</span> : null}
                    </th>
                    <td className="px-4 py-3 text-ink">{c.domain}</td>
                    <td className="px-4 py-3 text-ink">{c.country}</td>
                    <td className="px-4 py-3 text-ink">{c.employees ?? <span className="text-muted-aa">Not given</span>}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge status={c.status} />
                        {c.hold_reason ? <HoldReasonBadge reason={c.hold_reason} /> : null}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <ResearchBadge status={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 px-5 pb-5">
            <Button variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              Previous page
            </Button>
            <p className="text-sm text-muted-aa">
              Page {data.page} of {pages}
            </p>
            <Button variant="secondary" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
              Next page
            </Button>
          </nav>
        </Card>
      )}
    </FadeIn>
  );
}
