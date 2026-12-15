"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CAMPAIGN_NOTHING_STARTED_NOTE, type CampaignList, type CampaignView } from "@/lib/contracts/campaign";
import { campaignApi } from "@/lib/ui/api-campaign";
import { campaignHref, CAMPAIGN_VIEWER_TEXT, campaignsHref, parseCampaignFilter, plural, type CampaignFilter } from "@/lib/ui/campaign";
import { Banner } from "@/components/companies/Banner";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { CampaignCards, CampaignEmpty, CampaignFilterBar, CampaignSkeleton, CampaignTable } from "./CampaignList";
import { NewCampaignForm } from "./NewCampaignForm";

/**
 * What the list card shows, for each state: a failed load (with Try again), the skeleton while the first answer or a new filter loads, "no campaigns yet" or
 * "nothing in this filter" in plain words, or the campaigns as a table (768 px and up) and as cards (phones). Pure: the page owns the loading. `shownFilter` is the
 * filter the list in `data` was read for: a list read for another filter is not shown as if it were this one.
 */
export function CampaignsBody({
  data,
  shownFilter,
  error,
  filter,
  onFilter,
  onRetry,
}: {
  data: CampaignList | null;
  shownFilter: CampaignFilter | null;
  error: string | null;
  filter: CampaignFilter;
  onFilter: (f: CampaignFilter) => void;
  onRetry: () => void;
}) {
  if (error) return <ErrorBox className="mx-auto" title="Could not load the campaigns" message={error} onRetry={onRetry} />;
  if (!data) return <CampaignSkeleton />;
  const current = shownFilter === filter;
  return (
    <>
      <CampaignFilterBar value={filter} counts={data.counts} onChange={onFilter} />
      {!current ? (
        <CampaignSkeleton />
      ) : data.campaigns.length === 0 ? (
        <CampaignEmpty filter={filter} counts={data.counts} canCreate={data.can_create} onShowAll={() => onFilter("all")} />
      ) : (
        <>
          <p role="status" className="m-0 text-[13.5px] text-ink-muted">
            {plural(data.campaigns.length, "campaign", "campaigns")} shown, newest first
          </p>
          <CampaignTable campaigns={data.campaigns} />
          <CampaignCards campaigns={data.campaigns} />
        </>
      )}
    </>
  );
}

/** The calm line after a campaign was made: its name and the way to open it. It is a status, so a screen reader reads it when it appears. */
export function CampaignMadeNote({ campaign }: { campaign: Pick<CampaignView, "id" | "name"> }) {
  return (
    <Banner tone="ok" title="Campaign made">
      {campaign.name} is ready, with no companies in it yet.{" "}
      <Link href={campaignHref(campaign.id)} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
        Open {campaign.name}
      </Link>
      . Add companies from the Companies page or from a confirmed shortlist.
    </Banner>
  );
}

function CampaignsBodyLoader() {
  const router = useRouter();
  const search = useSearchParams();
  const filter = parseCampaignFilter(search.get("status"));
  const [data, setData] = useState<CampaignList | null>(null);
  const [shownFilter, setShownFilter] = useState<CampaignFilter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<CampaignView | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const list = await campaignApi.list(filter);
      if (ticket === latest.current) {
        setData(list);
        setShownFilter(filter);
      }
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [filter]);

  useEffect(() => {
    // Fetch when the address changes; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      {data && !data.can_create ? (
        <Banner tone="info" title="View only">
          {CAMPAIGN_VIEWER_TEXT}
        </Banner>
      ) : null}
      {data?.can_create ? (
        <NewCampaignForm
          onCreated={(c) => {
            setMade(c);
            void load();
          }}
        />
      ) : null}
      {made ? <CampaignMadeNote campaign={made} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-4 md:rounded-card md:bg-surface md:p-6 md:shadow-card" aria-busy={!data && !error ? true : undefined}>
        <CampaignsBody data={data} shownFilter={shownFilter} error={error} filter={filter} onFilter={(f) => router.replace(campaignsHref(f), { scroll: false })} onRetry={() => void load()} />
      </div>
    </div>
  );
}

/**
 * The Campaigns page (CR-015 phase C; kickoff decisions 8 and 9): the named groups of companies, each with the eight numbers of its funnel, from companies to
 * meetings and follow-ups due. Filters: Active, Archived, All with their counts (the filter lives in the page address). Everyone in the organization reads the
 * list; a Reviewer or Admin also sees the New campaign form (the server decides `can_create`). Nothing here starts research or sends a message.
 */
export function CampaignsView() {
  return (
    <FadeIn>
      <PageHeader title="Campaigns" description={`A campaign is a named group of companies you plan to contact together. See how far each one has come, from research to a reply. ${CAMPAIGN_NOTHING_STARTED_NOTE}`} />
      <Suspense fallback={<CampaignSkeleton />}>
        <CampaignsBodyLoader />
      </Suspense>
    </FadeIn>
  );
}
