"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, RefreshCw, Search, X } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import type { CompanyStatus } from "@/lib/contracts/status";
import { STATUS_INFO } from "@/components/ui/StatusBadge";
import { IconButton } from "@/components/ui/IconButton";
import {
  buildOptionGroups,
  matchPages,
  moveActive,
  noMatchTitle,
  resultsSummary,
  SEARCH_WORDS,
  type PageShortcutSource,
  type SearchOption,
} from "@/lib/ui/shell-search";
import { useCompanySearch, type CompanySearchState } from "./useCompanySearch";

/**
 * Search (CR-012 App frame board rows 6 and 7; page choices App frame 2 A and 3): companies by name and website address
 * (up to 5, newest first) and shortcuts to the pages the person can open ("Go to Holds"). Opens from the search button in the
 * bar and from Ctrl + K / ⌘ K on any page.
 *
 *   <SearchDialog open={open} onClose={() => setOpen(false)} returnFocusRef={searchButton} pages={navFor(roles)} />
 *
 * A native modal <dialog>: a box near the top of the screen from 768 px (a tap on the dimmed page closes it), the whole
 * screen on a phone. The typing box is a combobox over a listbox: ↑ ↓ move, Enter opens, the Tab key stays inside, Escape or Close
 * closes it and the keyboard goes back to where it was (the search button when it was opened with the mouse). Nothing is searched
 * before 2 letters; each state is said in words for screen readers too (the visually hidden status line).
 */
export function SearchDialog({
  open,
  onClose,
  returnFocusRef,
  pages,
}: {
  open: boolean;
  onClose: () => void;
  /** Where the keyboard goes back to when nothing better is known (the search button). */
  returnFocusRef: React.RefObject<HTMLElement | null>;
  pages: PageShortcutSource[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("input")?.focus();
    }
    if (!open && dialog.open) {
      dialog.close();
      const back = opener.current && opener.current.isConnected && opener.current !== document.body ? opener.current : returnFocusRef.current;
      back?.focus();
      opener.current = null;
    }
  }, [open, returnFocusRef]);

  return (
    <dialog
      ref={ref}
      aria-label="Search"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A tap on the dimmed page behind the box closes it (from 768 px; a phone has no page showing).
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx(
        "m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto rounded-none bg-surface p-0 text-ink backdrop:bg-ink/[0.38]",
        "md:mx-auto md:mt-24 md:mb-auto md:h-fit md:max-h-[calc(100dvh-8rem)] md:w-[640px] md:max-w-[calc(100vw-2rem)] md:rounded-[18px]",
        "md:shadow-[0_0_0_1px_var(--p-line),0_24px_48px_-20px_color-mix(in_srgb,var(--p-ink)_38%,transparent),0_4px_10px_color-mix(in_srgb,var(--p-ink)_8%,transparent)]",
      )}
    >
      {open ? <SearchPanel pages={pages} onClose={onClose} /> : null}
    </dialog>
  );
}

function SearchPanel({ pages, onClose }: { pages: PageShortcutSource[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const { state, retry } = useCompanySearch(query);
  const listId = useId();

  const groups = buildOptionGroups(state.phase === "done" ? state.companies : [], state.phase === "done" ? matchPages(pages, query) : []);
  const options = groups.options;

  // The first option is active; the arrow keys move it; a new list starts at the first option again.
  const optionsKey = options.map((o) => o.id).join("|");
  const [moved, setMoved] = useState<{ key: string; index: number }>({ key: "", index: 0 });
  const activeIndex = options.length === 0 ? -1 : moved.key === optionsKey ? moved.index : 0;
  const activeId = activeIndex >= 0 ? options[activeIndex].id : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function go(option: SearchOption) {
    onClose();
    router.push(option.href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setMoved({ key: optionsKey, index: moveActive(activeIndex, e.key === "ArrowDown" ? 1 : -1, options.length) });
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      go(options[activeIndex]);
    }
  }

  const hasList = state.phase === "done" && options.length > 0;
  const noMatch = state.phase === "done" && options.length === 0;
  const summary = state.phase === "done" ? resultsSummary(groups.companies.length, groups.pages.length) : "";

  return (
    <div className="flex flex-col gap-0.5 p-3 pb-4 leading-[normal] md:p-2.5">
      <div className="mb-1 flex items-center gap-2">
        <div className="flex h-[52px] min-w-0 flex-1 items-center gap-2.5 rounded-[14px] px-3.5 text-[15px] shadow-[inset_0_0_0_2px_var(--p-focus)]">
          <Search aria-hidden className="size-[18px] shrink-0" strokeWidth={1.8} />
          <input
            type="text"
            role="combobox"
            aria-label="Search companies and pages"
            aria-autocomplete="list"
            aria-expanded={hasList}
            aria-controls={hasList ? listId : undefined}
            aria-activedescendant={hasList ? activeId : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder={SEARCH_WORDS.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-muted"
          />
          <kbd aria-hidden className="ml-auto hidden rounded-md bg-surface-sunken px-[7px] py-[3px] font-sans text-[11.5px] font-semibold text-ink-muted md:inline-block">
            Esc
          </kbd>
        </div>
        <span className="hidden md:inline-flex">
          <IconButton label="Close search" icon={X} onClick={onClose} />
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-[14px] px-3.5 text-[13.5px] font-semibold text-ink shadow-[inset_0_0_0_1px_var(--p-line)] hover:bg-surface-sunken md:hidden"
        >
          Close
        </button>
      </div>

      {/* Said aloud for screen readers each time the state changes; the visible words are below. */}
      <p role="status" className="sr-only">
        {announcement(state, query, summary, noMatch)}
      </p>

      {state.phase === "idle" ? <Hint>{SEARCH_WORDS.idle}</Hint> : null}
      {state.phase === "short" ? <Hint>{SEARCH_WORDS.short}</Hint> : null}
      {state.phase === "searching" ? (
        <Hint>
          <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand motion-reduce:animate-none" />
          {SEARCH_WORDS.searching}
        </Hint>
      ) : null}

      {state.phase === "error" ? (
        <div role="alert" className="flex items-center gap-2.5 rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-normal text-danger">
          <CircleAlert aria-hidden className="size-[18px] shrink-0" />
          <p className="min-w-0 flex-1">{SEARCH_WORDS.failed}</p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[14px] bg-surface-sunken px-3.5 text-[13.5px] font-semibold text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))]"
          >
            <RefreshCw aria-hidden className="size-4" />
            Try again
          </button>
        </div>
      ) : null}

      {noMatch ? (
        <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
          <Search aria-hidden className="size-6 text-brand" strokeWidth={1.8} />
          <h2 className="text-base leading-[1.3] font-bold">{noMatchTitle(query)}</h2>
          <p className="text-sm text-ink-muted">{SEARCH_WORDS.emptyHint}</p>
        </div>
      ) : null}

      {hasList ? (
        <div id={listId} role="listbox" aria-label="Search results">
          {groups.companies.length > 0 ? (
            <div role="group" aria-label="Companies">
              <GroupLabel>Companies</GroupLabel>
              {groups.companies.map((o) => (
                <OptionRow key={o.id} option={o} active={o.id === activeId} onActivate={() => setMoved({ key: optionsKey, index: options.indexOf(o) })} onPick={onClose}>
                  <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-center md:gap-2.5">
                    <span className="text-sm font-semibold break-words md:max-w-[60%] md:shrink-0 md:truncate md:break-normal md:whitespace-nowrap">{o.name}</span>
                    <span className="min-w-0 truncate text-[12.5px] text-ink-muted">{o.domain}</span>
                  </span>
                  <StatusChip status={o.status} />
                </OptionRow>
              ))}
            </div>
          ) : null}
          {groups.pages.length > 0 ? (
            <div role="group" aria-label="Pages">
              <GroupLabel>Pages</GroupLabel>
              {groups.pages.map((o) => {
                const Icon = o.icon;
                return (
                  <OptionRow key={o.id} option={o} active={o.id === activeId} onActivate={() => setMoved({ key: optionsKey, index: options.indexOf(o) })} onPick={onClose}>
                    <span className="inline-flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
                      <Icon aria-hidden className="size-[15px]" strokeWidth={1.8} />
                      {o.label}
                    </span>
                  </OptionRow>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasList || noMatch ? (
        <p className="mx-2 mt-1.5 mb-0.5 text-xs leading-[15px] text-ink-muted">
          {hasList ? <span className="hidden md:inline">↑ ↓ to move · Enter to open · </span> : null}
          {summary}
        </p>
      ) : null}
    </div>
  );
}

function announcement(state: CompanySearchState, query: string, summary: string, noMatch: boolean): string {
  switch (state.phase) {
    case "short":
      return SEARCH_WORDS.short;
    case "searching":
      return SEARCH_WORDS.searching;
    case "done":
      return noMatch ? `${noMatchTitle(query)}. ${SEARCH_WORDS.noResults}.` : summary;
    default:
      return "";
  }
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="mx-2 my-2.5 flex items-center gap-2 text-sm text-ink-muted">{children}</p>;
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p aria-hidden className="mx-2 mt-2.5 mb-1 text-[11.5px] font-semibold tracking-[0.06em] text-ink-muted uppercase">
      {children}
    </p>
  );
}

function OptionRow({
  option,
  active,
  onActivate,
  onPick,
  children,
}: {
  option: SearchOption;
  active: boolean;
  onActivate: () => void;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      id={option.id}
      href={option.href}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onMouseMove={onActivate}
      onClick={onPick}
      className={cx(
        "flex min-h-12 items-center gap-2 rounded-[12px] px-2.5 text-ink no-underline hover:text-ink max-md:min-h-[60px] md:gap-2.5",
        active ? "bg-surface-sunken shadow-[inset_3px_0_0_var(--p-brand)]" : "",
      )}
    >
      {children}
    </Link>
  );
}

const CHIP_TONE = {
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-sunken text-ink-muted",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
} as const;

/** The company's status as the Companies page names it: its icon and word in a small round chip (never colour alone). */
function StatusChip({ status }: { status: CompanyStatus }) {
  const info = STATUS_INFO[status];
  const Icon = info.icon;
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-xs font-semibold whitespace-nowrap", CHIP_TONE[info.tone])}>
      <Icon aria-hidden className="size-[13px] shrink-0" strokeWidth={2} />
      {info.label}
    </span>
  );
}
