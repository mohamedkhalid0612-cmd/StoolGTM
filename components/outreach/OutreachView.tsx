"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import type { OutreachFilter, OutreachList, OutreachMessageView } from "@/lib/contracts/outreach";
import { ApiClientError } from "@/lib/ui/api";
import { campaignApi } from "@/lib/ui/api-campaign";
import { outreachApi } from "@/lib/ui/api-cr015";
import { campaignHref, parseCampaignIdParam } from "@/lib/ui/campaign";
import { applySaved, outreachHref, parseOutreachFilter } from "@/lib/ui/outreach";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { useSession } from "@/components/shell/SessionProvider";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { OutreachCards, OutreachEmpty, OutreachFilterBar, OutreachSkeleton, OutreachTable } from "./OutreachList";

/** The campaign the page is limited to (`?campaign_id=`): its id, and its name once it is known. */
export interface CampaignChipData {
  id: string;
  name: string | null;
}

/**
 * The removable chip "Campaign: Spring logistics push" (CR-015 phase C) that says the list is limited to the messages marked as sent in one campaign. The name is a link
 * to the campaign; the X takes the limit off. A line beside it says the counts on the filters are still for every campaign, as the server counts them.
 */
export function CampaignChip({ campaign, onClear }: { campaign: CampaignChipData; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-surface-sunken pr-1 pl-4 text-sm text-ink">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Campaign:{" "}
          {campaign.name ? (
            <Link href={campaignHref(campaign.id)} className="font-semibold text-link underline underline-offset-[3px]">
              {campaign.name}
            </Link>
          ) : (
            <span className="text-ink-muted">loading</span>
          )}
        </span>
        <button
          type="button"
          onClick={onClear}
          aria-label={`Remove the campaign filter${campaign.name ? ` for ${campaign.name}` : ""} and show every sent message`}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink transition-colors hover:bg-line"
        >
          <X aria-hidden className="size-4" />
        </button>
      </span>
      <p className="m-0 text-[13px] leading-snug text-ink-muted">Only messages sent in this campaign are listed. The numbers on the filters count every campaign.</p>
    </div>
  );
}

/**
 * What the list card shows, for each state: a failed load (with Try again), the skeleton while the first answer or a new filter loads, "no sent messages
 * yet" or "nothing matches this filter" in plain words, or the messages as a table (768 px and up) and as cards (phones). Pure: the page owns the loading.
 * `shownFilter` is the filter the list in `data` was read for: a list read for another filter is not shown as if it were this one.
 *
 * Phase C: `campaign` is the campaign the page is limited to (a chip says so and `onClearCampaign` takes it off); `shownCampaignId` is the campaign the list in `data`
 * was read for, so a list for another campaign is not shown as if it were this one. `campaignProblem` replaces the list when the campaign is unknown.
 */
export function OutreachBody({
  data,
  shownFilter,
  error,
  filter,
  onFilter,
  onRetry,
  onSaved,
  campaign = null,
  shownCampaignId = null,
  onClearCampaign,
}: {
  data: OutreachList | null;
  shownFilter: OutreachFilter | null;
  error: string | null;
  filter: OutreachFilter;
  onFilter: (f: OutreachFilter) => void;
  onRetry: () => void;
  onSaved: (m: OutreachMessageView) => void;
  campaign?: CampaignChipData | null;
  shownCampaignId?: string | null;
  onClearCampaign?: () => void;
}) {
  if (error) return <ErrorBox className="mx-auto" title="Could not load the sent messages" message={error} onRetry={onRetry} />;
  if (!data) return <OutreachSkeleton />;
  const current = shownFilter === filter && (shownCampaignId ?? null) === (campaign?.id ?? null);
  return (
    <>
      <OutreachFilterBar value={filter} counts={data.counts} onChange={onFilter} />
      {campaign && onClearCampaign ? <CampaignChip campaign={campaign} onClear={onClearCampaign} /> : null}
      {!current ? (
        <OutreachSkeleton />
      ) : data.items.length === 0 ? (
        <OutreachEmpty
          filter={filter}
          anySent={data.counts.all > 0}
          inCampaign={campaign !== null}
          onShowAll={() => {
            if (campaign && onClearCampaign) onClearCampaign();
            else onFilter("all");
          }}
        />
      ) : (
        <>
          <p role="status" className="m-0 text-[13.5px] text-ink-muted">
            {data.items.length} {data.items.length === 1 ? "message" : "messages"} shown, newest first
          </p>
          <OutreachTable items={data.items} onSaved={onSaved} />
          <OutreachCards items={data.items} onSaved={onSaved} />
        </>
      )}
    </>
  );
}

function OutreachBodyLoader() {
  const router = useRouter();
  const search = useSearchParams();
  const { me } = useSession();
  const canUpdate = can(me?.roles, "review");
  const filter = parseOutreachFilter(search.get("filter"));
  // Phase C: `?campaign_id=` limits the page to the messages marked as sent in one campaign. Anything that is not an id is ignored.
  const campaignId = parseCampaignIdParam(search.get("campaign_id"));
  const [data, setData] = useState<OutreachList | null>(null);
  const [shownFilter, setShownFilter] = useState<OutreachFilter | null>(null);
  const [shownCampaignId, setShownCampaignId] = useState<string | null>(null);
  const [campaignName, setCampaignName] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; unknownCampaign: boolean } | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setError(null);
    try {
      const [list, named] = await Promise.all([
        outreachApi.listOutreach(filter, campaignId ?? undefined),
        // The name for the chip. A failure here never blocks the list: the chip then waits for the name from a message.
        campaignId ? campaignApi.get(campaignId).then((d) => d.campaign.name, () => null) : Promise.resolve(null),
      ]);
      if (ticket === latest.current) {
        setData(list);
        setShownFilter(filter);
        setShownCampaignId(campaignId);
        setCampaignName(named ?? list.items.find((i) => i.campaign?.id === campaignId)?.campaign?.name ?? null);
      }
    } catch (e) {
      if (ticket === latest.current) setError({ message: e instanceof Error ? e.message : "Something went wrong.", unknownCampaign: campaignId !== null && e instanceof ApiClientError && e.status === 404 });
    }
  }, [filter, campaignId]);

  useEffect(() => {
    // Fetch when the address changes; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const onSaved = useCallback((saved: OutreachMessageView) => setData((d) => (d ? applySaved(d, saved) : d)), []);
  const clearCampaign = () => router.replace(outreachHref(filter), { scroll: false });

  return (
    <div className="flex flex-col gap-4">
      {!canUpdate ? (
        <Banner tone="info" title="View only">
          You can read the sent messages here. Only a reviewer or admin can record an outcome or change a follow-up date.
        </Banner>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-4 md:rounded-card md:bg-surface md:p-6 md:shadow-card" aria-busy={!data && !error ? true : undefined}>
        {error?.unknownCampaign ? (
          <ErrorBox className="mx-auto" title="Campaign not found" message={error.message} onRetry={() => router.replace(outreachHref("all"), { scroll: false })} retryLabel="Show all sent messages" />
        ) : (
          <OutreachBody
            data={data}
            shownFilter={shownFilter}
            error={error?.message ?? null}
            filter={filter}
            onFilter={(f) => router.replace(outreachHref(f, campaignId), { scroll: false })}
            onRetry={() => void load()}
            onSaved={onSaved}
            campaign={campaignId ? { id: campaignId, name: campaignName } : null}
            shownCampaignId={shownCampaignId}
            onClearCampaign={clearCampaign}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The Outreach page (CR-015 phase A; kickoff decisions 2, 5 and 7): every message a person marked as sent, newest first, with the company, when and where it
 * was sent, the outcome and the follow-up date (phase B: a Reviewer or Admin can change that date here). Filters: All, Waiting for outcome, Due, each with its count; the filter lives in the page address
 * (`?filter=due`, where Home's "Follow-ups due" card goes). Everyone in the organization reads the list; only a Reviewer or Admin has a working outcome
 * selector (the server decides `can_update` for each row). Nothing here sends a message: it records what a person did.
 */
export function OutreachView() {
  return (
    <FadeIn>
      <PageHeader
        title="Outreach"
        description="The messages you marked as sent. Record what happened with each one. Nothing is sent by this product: you send the message yourself, then record it here."
      />
      <Suspense fallback={<OutreachSkeleton />}>
        <OutreachBodyLoader />
      </Suspense>
    </FadeIn>
  );
}
