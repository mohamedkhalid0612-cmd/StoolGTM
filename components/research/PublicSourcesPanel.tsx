"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import { MENTIONS_NOTICE, type MentionList } from "@/lib/contracts/mentions";
import { api, ApiClientError } from "@/lib/ui/api";
import { countLabel, displayUrl, groupMentions, hostOf, orderSocialLinks, safeHref, SKIPPED_FALLBACK, viewFor } from "@/lib/ui/mentions";
import { Card } from "@/components/ui/Card";
import { Alert, ErrorState, Skeleton } from "@/components/ui/States";

/** Platform name as a small text badge (the name carries the meaning, never colour alone). Untrusted text is never rendered as HTML. */
function PlatformBadge({ label }: { label: string }) {
  return <span className="inline-flex items-center rounded-full border border-secondary/30 bg-secondary/10 px-2.5 py-0.5 text-xs font-medium text-secondary">{label}</span>;
}

const LINK_CLASS = "inline-flex min-h-11 items-center gap-1.5 font-medium text-secondary underline break-all sm:min-h-0";

/** An external link: plain anchor, new tab, no opener or referrer. Rendered only when the scheme is http(s); otherwise the text is shown unlinked. */
function ExternalAnchor({ url, label, children }: { url: string; label: string; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return <span className="text-muted-aa">{children}</span>;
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
    <section aria-labelledby="social-links-heading" className="space-y-2">
      <h3 id="social-links-heading" className="text-sm font-medium text-ink">
        Listed on the company&apos;s own website
      </h3>
      <p className="text-xs text-muted-aa">Links the company shows on its own site. We only list them; we do not open these pages.</p>
      <ul className="space-y-2">
        {ordered.map((l, i) => (
          <li key={`${l.platform}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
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
    <section aria-labelledby="mentions-heading" className="space-y-3">
      <h3 id="mentions-heading" className="text-sm font-medium text-ink">
        Mentioned in public search results
      </h3>
      <p className="text-sm text-muted-aa">{MENTIONS_NOTICE}</p>
      {groups.map((g) => (
        <div key={g.platform} className="space-y-2">
          <h4 className="flex items-center gap-2 text-sm font-medium text-ink">
            <PlatformBadge label={g.label} />
            <span className="text-xs font-normal text-muted-aa">{countLabel(g.mentions.length, "result")}</span>
          </h4>
          <ul className="space-y-3">
            {g.mentions.map((m) => {
              const host = hostOf(m.source_url);
              return (
                <li key={m.id} className="space-y-1 rounded-control border border-line bg-card p-3">
                  <p className="text-sm font-medium break-words text-ink">{m.title || "Untitled result"}</p>
                  {m.snippet ? <blockquote className="border-l-2 border-line pl-3 text-sm break-words text-muted-aa">&ldquo;{m.snippet}&rdquo;</blockquote> : null}
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-aa">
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
    <Card aria-labelledby="public-sources-heading" aria-busy={state === null} className="space-y-4">
      <h2 id="public-sources-heading" className="text-lg">
        Public sources
      </h2>
      <p className="max-w-2xl text-sm text-muted-aa">
        Context from public search results about this company, collected with its research. Shown as found, not checked, and never used for the score.
      </p>

      {state === null ? (
        <div role="status" aria-label="Loading public sources" className="space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-20" />
        </div>
      ) : "error" in state ? (
        <ErrorState title="Could not load public sources" message={state.error} onRetry={() => { setState(null); setTick((n) => n + 1); }} />
      ) : (
        <>
          {list && view === "skipped" ? (
            <Alert tone="info" title="Public search was not run">
              {list.message ?? SKIPPED_FALLBACK}
            </Alert>
          ) : null}
          {list && view === "empty" ? (
            <Alert tone="info" title="Nothing public found for this company">
              {list.message ?? "The search ran and found no public pages that name this company."}
            </Alert>
          ) : null}
          {list && view === "content" ? (
            <div className="space-y-5">
              <p className="text-sm font-medium text-ink">
                {countLabel(list.social_links.length, "link")} on its website, {countLabel(list.mentions.length, "public result")}
              </p>
              {list.message ? (
                <Alert tone="warning" title="Note">
                  {list.message}
                </Alert>
              ) : null}
              <SocialLinks links={list.social_links} />
              <MentionGroups mentions={list.mentions} />
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
