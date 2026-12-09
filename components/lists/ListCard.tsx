"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ListEntry } from "@/lib/contracts/company";
import { cx } from "@/lib/ui/cx";
import { newestFirst, pageCount, pageSlice } from "@/lib/ui/import-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { Banner, Btn, ConfirmWindow, EmptyBox, SkeletonBlock } from "@/components/imports/parts";
import { LIST_COPY, type ListState } from "./useList";

function Tile({ label, value, on, className }: { label: string; value: number; on?: boolean; className?: string }) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1 rounded-2xl px-4 py-3.5", on ? "bg-brand text-on-brand" : "bg-surface-sunken", className)}>
      <dt className={cx("text-[12.5px] font-medium", on ? "text-on-brand/85" : "text-ink-muted")}>{label}</dt>
      <dd className="m-0 text-[26px] leading-[1.1] font-medium tracking-[-0.02em] tabular-nums">{value.toLocaleString("en-GB")}</dd>
    </div>
  );
}

function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  return (
    <nav aria-label={label} className="flex flex-col items-stretch gap-2 md:flex-row md:items-center md:justify-between md:gap-3">
      <span className="order-first text-center text-[13.5px] text-ink-muted md:order-none">
        Page {page} of {pages}
      </span>
      <div className="flex gap-2 md:contents">
        <Btn variant="secondary" icon={ChevronLeft} disabled={page <= 1} onClick={() => onPage(page - 1)} className="flex-1 px-2.5 md:order-first md:flex-none md:px-[18px]">
          Previous page
        </Btn>
        <Btn variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} className="flex-1 px-2.5 md:flex-none md:px-[18px]">
          Next page
          <ChevronRight aria-hidden className="size-4" />
        </Btn>
      </div>
    </nav>
  );
}

/** A value that may wrap only after an "@", so a long address breaks in a readable place and a domain never splits in a word. */
function Breakable({ value }: { value: string }) {
  const parts = value.split("@");
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 ? "@" : null}
      {i > 0 ? <wbr /> : null}
      {p}
    </span>
  ));
}

const dateOf = (e: ListEntry) => new Date(e.added_at).toLocaleDateString("en-GB");

/**
 * One list's card (Lists choices 10, 11, 13, 14): the title with its count, the numbers, then the entries newest first, 25 to a
 * page. From 768 px a table (Value, Type and Reason for the do-not-contact list; Value and Added for existing clients); below it
 * a card per entry with the value first, the details with their labels and a full-width Remove. Only admins see Remove.
 */
export function ListCard({ list, isAdmin }: { list: ListState; isAdmin: boolean }) {
  const { kind, entries, error, removeError, pending, removing } = list;
  const copy = LIST_COPY[kind];
  const Icon = copy.icon;
  const [page, setPage] = useState(1);
  const sorted = entries ? newestFirst(entries) : [];
  const pages = pageCount(sorted.length);
  const current = Math.min(page, pages);
  const rows = pageSlice(sorted, current);
  const withType = kind === "suppression";

  return (
    <BentoCard
      title={
        <span className="inline-flex items-center gap-2">
          <Icon aria-hidden className="size-5 shrink-0 text-brand" />
          {copy.title}
          {entries ? <span className="text-[15px] font-normal text-ink-muted">({entries.length.toLocaleString("en-GB")})</span> : null}
        </span>
      }
      description={copy.intro}
      bodyClassName="gap-3.5"
    >
      {entries && entries.length > 0 ? (
        <dl className="m-0 grid grid-cols-2 items-center gap-2.5 md:grid-cols-3">
          <Tile label="entries" value={entries.length} on className={withType ? "col-span-2 md:col-span-1" : ""} />
          {withType ? (
            <>
              <Tile label="domains" value={entries.filter((e) => e.type === "domain").length} />
              <Tile label="email addresses" value={entries.filter((e) => e.type === "email").length} />
            </>
          ) : (
            <p className="col-span-2 m-0 ml-1 text-[13px] text-ink-muted">This list takes domains only.</p>
          )}
        </dl>
      ) : null}

      {removeError ? (
        <Banner tone="danger" title="Not removed">
          <p>{removeError}</p>
        </Banner>
      ) : null}

      {error ? (
        <div className="flex justify-center">
          <ErrorBox message={error} onRetry={() => void list.load()} />
        </div>
      ) : entries === null ? (
        <div role="status" aria-label={`Loading ${copy.title}`}>
          <SkeletonBlock className="h-24" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyBox icon={Icon} title="Nothing on this list yet.">
          {isAdmin ? "Add values below." : "An admin can add values."}
        </EmptyBox>
      ) : (
        <>
          <div tabIndex={0} role="region" aria-label={copy.title} className="relative hidden overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] md:block">
            <table className="w-full border-collapse text-left text-[13.5px]">
              <caption className="sr-only">{withType ? `${copy.title}: each value with its type, reason and the date it was added` : `${copy.title}: each value with the date it was added`}</caption>
              <thead>
                <tr className="bg-surface-sunken">
                  <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                    Value
                  </th>
                  {withType ? (
                    <>
                      <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                        Type
                      </th>
                      <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                        Reason
                      </th>
                    </>
                  ) : null}
                  <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                    Added
                  </th>
                  {isAdmin ? (
                    <th scope="col" className="w-px px-3.5 py-3">
                      <span className="sr-only">Remove</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-t border-line align-middle">
                    <th scope="row" className="px-3.5 py-3 text-left font-semibold text-ink [overflow-wrap:normal]">
                      <Breakable value={e.value} />
                    </th>
                    {withType ? (
                      <>
                        <td className="px-3.5 py-3 whitespace-nowrap text-ink">{e.type === "domain" ? "Domain" : "Email"}</td>
                        <td className="min-w-32 px-3.5 py-3 text-ink">{e.reason ?? <span className="text-ink-muted">None</span>}</td>
                      </>
                    ) : null}
                    <td className="px-3.5 py-3 whitespace-nowrap text-ink">{dateOf(e)}</td>
                    {isAdmin ? (
                      <td className="w-px px-3.5 py-1.5 whitespace-nowrap">
                        <Btn variant="soft" size="sm" onClick={() => list.setPending(e)}>
                          Remove<span className="sr-only"> {e.value}</span>
                        </Btn>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul aria-label={copy.title} className="m-0 flex list-none flex-col p-0 md:hidden">
            {rows.map((e) => (
              <li key={e.id} className="flex flex-col gap-1.5 border-t border-line py-3 first:border-t-0 first:pt-0">
                <b className="text-[15px] font-semibold break-all">{e.value}</b>
                <div className="flex flex-wrap gap-x-3.5 gap-y-0.5 text-[13px] text-ink-muted">
                  {withType ? (
                    <>
                      <span>
                        Type <b className="font-semibold text-ink">{e.type === "domain" ? "Domain" : "Email"}</b>
                      </span>
                      <span>
                        Reason <b className="font-semibold text-ink">{e.reason ?? "None"}</b>
                      </span>
                    </>
                  ) : null}
                  <span>
                    Added <b className="font-semibold text-ink">{dateOf(e)}</b>
                  </span>
                </div>
                {isAdmin ? (
                  <Btn variant="soft" size="sm" className="mt-1 w-full" onClick={() => list.setPending(e)}>
                    Remove<span className="sr-only"> {e.value}</span>
                  </Btn>
                ) : null}
              </li>
            ))}
          </ul>

          {pages > 1 ? <Pager page={current} pages={pages} onPage={setPage} label={`Pages of ${copy.title}`} /> : null}
        </>
      )}

      {isAdmin ? null : <p className="m-0 mt-auto border-t border-line pt-3.5 text-[13.5px] text-ink-muted">Only an admin can add or remove values.</p>}

      <ConfirmWindow
        open={pending !== null}
        title={`Remove ${pending?.value ?? "this entry"}?`}
        confirmLabel="Remove entry"
        tone="danger"
        busy={removing}
        onConfirm={() => void list.confirmRemove()}
        onCancel={() => list.setPending(null)}
      >
        <p className="m-0">
          {kind === "suppression"
            ? "Future imports of this value will no longer be stopped. Companies already marked Suppressed stay that way until a person changes them."
            : "Future imports of this value will no longer be stopped as an existing client."}{" "}
          The removal is recorded with your name.
        </p>
      </ConfirmWindow>
    </BentoCard>
  );
}
