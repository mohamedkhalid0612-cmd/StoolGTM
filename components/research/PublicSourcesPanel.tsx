"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import { MENTIONS_NOTICE, type MentionList } from "@/lib/contracts/mentions";
import { api, ApiClientError } from "@/lib/ui/api";
import { countLabel, displayUrl, groupMentions, hostOf, orderSocialLinks, safeHref, SKIPPED_FALLBACK, viewFor } from "@/lib/ui/mentions";
import { Banner } from "@/components/companies/Banner";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ErrorBox } from "@/components/ui/ErrorBox";

/** Platform name as a small text tag (the name carries the meaning, never colour alone). Untrusted text is never rendered as HTML. */
function PlatformBadge({ label }: { label: string }) {
  return <span className="inline-flex min-h-7 items-center rounded-full bg-surface-sunken px-2.5 text-[12.5px] font-medium text-ink">{label}</span>;
}

const LINK_CLASS = "inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-link underline underline-offset-[3px] break-all";

/** An external link: plain anchor, new tab, no opener or referrer. Rendered only when the scheme is http(s); otherwise the text is shown unlinked. */
function ExternalAnchor({ url, label, children }: { url: string; label: string; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return <span className="text-ink-muted">{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label} (opens in a new tab)`} className={LINK_CLASS}>
      {children}
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
    </a>
  );
}

export function SocialLinks({ links }: { links: MentionList["social_links"] }) {
  const ordered = orderSocialLinks(links);
  if (ordered.length === 0) return null;
  return (
    <section aria-labelledby="social-links-heading" className="flex flex-col gap-2">
      <h3 id="social-links-heading" className="m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]">
        Listed on the company&apos;s own website
      </h3>
      <p className="m-0 text-xs leading-[1.45] text-ink-muted">Links the company shows on its own site. We only list them; we do not open these pages.</p>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {ordered.map((l, i) => (
          <li key={`${l.platform}-${i}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <PlatformBadge label={l.label} />
            <ExternalAnchor url={l.url} label={`${l.label} page of this company`}>
              {displayUrl(l.url) ?? l.url}
            </ExternalAnchor>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MentionGroups({ mentions }: { mentions: MentionList["mentions"] }) {
  const groups = groupMentions(mentions);
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="mentions-heading" className="flex flex-col gap-3">
      <h3 id="mentions-heading" className="m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]">
        Mentioned in public search results
      </h3>
      <p className="m-0 text-xs leading-[1.45] text-ink-muted">{MENTIONS_NOTICE}</p>
      {groups.map((g) => (
        <div key={g.platform} className="flex flex-col gap-2">
          <h4 className="m-0 flex items-center gap-2.5 text-[13px] font-normal">
            <PlatformBadge label={g.label} />
            <span className="text-ink-muted">{countLabel(g.mentions.length, "result")}</span>
          </h4>
          <ul className="m-0 grid list-none grid-cols-1 gap-2.5 p-0 md:grid-cols-2">
            {g.mentions.map((m) => {
              const host = hostOf(m.source_url);
              return (
                <li key={m.id} className="flex min-w-0 flex-col gap-2 rounded-2xl px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
                  <b className="text-sm leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{m.title || "Untitled result"}</b>
                  {m.snippet ? <blockquote className="m-0 border-l-2 border-line-strong pl-3 text-[13.5px] leading-normal text-pretty text-ink [overflow-wrap:anywhere]">&ldquo;{m.snippet}&rdquo;</blockquote> : null}
                  <p className="m-0 flex flex-wrap items-center gap-x-4 text-[12.5px] text-ink-muted">
                    {host ? <span>{host}</span> : null}
                    <ExternalAnchor url={m.source_url} label={`Open source: ${m.title || host || "result"}`}>
                      Open source
                    </ExternalAnchor>
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * "Public sources" (CR-008 Phase 1): the social links the company lists on its own website and the mentions the search found.
 * Read only. Everything shown is untrusted text; the server decides what is kept. Never used for the score.
 */
export function PublicSourcesPanel({ company }: { company: CompanyDetail }) {
  const [state, setState] = useState<{ list: MentionList } | { error: string } | null>(null);
  const [tick, setTick] = useState(0);

  const companyId = company.id;
  const status = company.status;
  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const list = await api.getMentions(companyId);
        if (!stale) setState({ list });
      } catch (e) {
        if (stale) return;
        setState({ error: e instanceof ApiClientError && e.status === 404 ? "We could not find public sources for this company." : e instanceof Error ? e.message : "Something went wrong." });
      }
    })();
    return () => {
      stale = true;
    };
    // The status changes when a research run finishes, which is when new public sources can exist.
  }, [companyId, status, tick]);

  const list = state && "list" in state ? state.list : null;
  const view = list ? viewFor(list) : null;

  return (
    <BentoCard title="Public sources" busy={state === null} bodyClassName="gap-4">
      <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">
        Context from public search results about this company, collected with its research. Shown as found, not checked, and never used for the score.
      </p>

      {state === null ? (
        <div role="status" aria-label="Loading public sources" className="flex flex-col gap-3">
          <div aria-hidden className="h-6 w-40 animate-pulse rounded-[10px] bg-surface-sunken" />
          <div aria-hidden className="h-20 animate-pulse rounded-[10px] bg-surface-sunken" />
        </div>
      ) : "error" in state ? (
        <ErrorBox
          className="mx-auto"
          title="Could not load public sources"
          message={state.error}
          onRetry={() => {
            setState(null);
            setTick((n) => n + 1);
          }}
        />
      ) : (
        <>
          {list && view === "skipped" ? (
            <Banner tone="info" title="Public search was not run">
              {list.message ?? SKIPPED_FALLBACK}
            </Banner>
          ) : null}
          {list && view === "empty" ? (
            <Banner tone="info" title="Nothing public found for this company">
              {list.message ?? "The search ran and found no public pages that name this company."}
            </Banner>
          ) : null}
          {list && view === "content" ? (
            <div className="flex flex-col gap-4">
              <p className="m-0 text-sm font-semibold text-ink">
                {countLabel(list.social_links.length, "link")} on its website, {countLabel(list.mentions.length, "public result")}
              </p>
              {list.message ? (
                <Banner tone="warn" title="Note">
                  {list.message}
                </Banner>
              ) : null}
              <SocialLinks links={list.social_links} />
              <MentionGroups mentions={list.mentions} />
            </div>
          ) : null}
        </>
      )}
    </BentoCard>
  );
}
