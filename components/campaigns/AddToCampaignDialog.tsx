"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { FolderPlus } from "lucide-react";
import { CAMPAIGN_NOTHING_STARTED_NOTE, type CampaignAddResult, type CampaignChannel, type CampaignView } from "@/lib/contracts/campaign";
import { campaignApi } from "@/lib/ui/api-campaign";
import { addResultWords, campaignHref, checkCampaignName, plural } from "@/lib/ui/campaign";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { NewCampaignFields, nameProblem } from "./NewCampaignForm";
import { CampaignChannelWords } from "./parts";

/** The radio value of "A new campaign". Campaign ids are UUIDs, so it never matches one. */
export const NEW_CHOICE = "new";
export const CHOOSE_CAMPAIGN_MESSAGE = "Choose a campaign first.";

const OPTION =
  "flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-[:checked]:shadow-[inset_0_0_0_2px_var(--p-brand)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus";

/**
 * The first step of "Add to campaign": choose one of the ACTIVE campaigns, or make a new one (a name and a channel) and add the companies to it. Pure: the box
 * owns the loading and the calls. The button is dimmed, with its reason in words, until something is chosen. The words say what adding is not: it starts no
 * research and writes no message.
 */
export function AddToCampaignChooser({
  idPrefix,
  count,
  campaigns,
  loadError,
  choice,
  onChoice,
  name,
  onName,
  channel,
  onChannel,
  nameError,
  failure,
  busy,
  onSubmit,
  onCancel,
  onRetry,
}: {
  idPrefix: string;
  count: number;
  campaigns: readonly CampaignView[] | null;
  loadError: string | null;
  choice: string;
  onChoice: (v: string) => void;
  name: string;
  onName: (v: string) => void;
  channel: CampaignChannel;
  onChannel: (v: CampaignChannel) => void;
  nameError: string | null;
  failure: string | null;
  busy: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const whyOffId = `${idPrefix}-why`;
  const off = choice === "";
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!off) onSubmit();
      }}
      className="flex flex-col gap-4"
    >
      <p className="m-0 text-sm leading-[1.55] text-ink">
        {plural(count, "company", "companies")} will be added to one campaign. {CAMPAIGN_NOTHING_STARTED_NOTE}
      </p>

      {loadError ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="m-0 text-sm leading-[1.55] text-ink">{loadError}</p>
          <Btn size="sm" variant="sec" onClick={onRetry}>
            Try again
          </Btn>
        </div>
      ) : campaigns === null ? (
        <div role="status" aria-label="Loading campaigns" className="flex flex-col gap-2">
          {[0, 1].map((i) => (
            <div key={i} aria-hidden className="h-11 animate-pulse rounded-2xl bg-surface-sunken" />
          ))}
        </div>
      ) : (
        <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-2 text-[13px] font-semibold text-ink">{campaigns.length === 0 ? "You have no active campaign yet" : "Choose a campaign"}</legend>
          {campaigns.map((c) => (
            <label key={c.id} className={OPTION}>
              <input type="radio" name={`${idPrefix}-campaign`} value={c.id} checked={choice === c.id} onChange={() => onChoice(c.id)} className="mt-0.5 size-5 shrink-0 accent-brand" />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{c.name}</span>
                <span className="text-[13px] text-ink-muted">
                  <CampaignChannelWords channel={c.channel} /> · {plural(c.funnel.companies, "company", "companies")}
                </span>
              </span>
            </label>
          ))}
          <label className={OPTION}>
            <input type="radio" name={`${idPrefix}-campaign`} value={NEW_CHOICE} checked={choice === NEW_CHOICE} onChange={() => onChoice(NEW_CHOICE)} className="mt-0.5 size-5 shrink-0 accent-brand" />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-semibold text-ink">A new campaign</span>
              <span className="text-[13px] text-ink-muted">Make it now and add the companies to it.</span>
            </span>
          </label>
          {choice === NEW_CHOICE ? (
            <div className="flex flex-col gap-3 rounded-2xl bg-surface-sunken p-3.5">
              <NewCampaignFields idPrefix={idPrefix} name={name} onName={onName} channel={channel} onChannel={onChannel} error={nameError} disabled={busy} />
            </div>
          ) : null}
        </fieldset>
      )}

      {failure ? (
        <Banner tone="danger" title="Nothing was added">
          {failure}
        </Banner>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Btn variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Btn>
        <Btn type="submit" variant="pri" loading={busy} aria-disabled={off || undefined} aria-describedby={off ? whyOffId : undefined}>
          <FolderPlus aria-hidden className="size-4" />
          {choice === NEW_CHOICE ? "Create campaign and add" : "Add to campaign"}
        </Btn>
      </div>
      {off && campaigns !== null ? (
        <p id={whyOffId} className="m-0 -mt-2 text-right text-[13px] leading-snug text-ink-muted">
          {CHOOSE_CAMPAIGN_MESSAGE}
        </p>
      ) : null}
    </form>
  );
}

/**
 * The second step: what happened, in plain words. How many were added, how many were already in the campaign, and each company that was left out with the
 * server's own sentence (already in another active campaign, or not a lead), then a link to the campaign.
 */
export function AddResultPanel({ result, nameOf, onClose }: { result: CampaignAddResult; nameOf: (companyId: string) => string | undefined; onClose: () => void }) {
  const words = addResultWords(result, nameOf);
  return (
    <div className="flex flex-col gap-4">
      <div role="status" className="flex flex-col gap-1.5">
        <p className="m-0 text-sm leading-[1.55] font-semibold text-ink">{words.added}</p>
        {words.already ? <p className="m-0 text-sm leading-[1.55] text-ink">{words.already}</p> : null}
      </div>
      {words.skippedTitle ? (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-sm leading-[1.55] font-semibold text-ink">{words.skippedTitle}</p>
          <ul aria-label="Companies that were left out" className="m-0 flex list-none flex-col gap-2 p-0">
            {words.skipped.map((s) => (
              <li key={s.company_id} className="flex flex-col gap-0.5 rounded-2xl bg-surface-sunken px-3.5 py-3 text-sm leading-[1.55]">
                <b className="font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</b>
                <span className="text-ink">{s.sentence}</span>
                {s.campaign ? (
                  <Link href={campaignHref(s.campaign.id)} className="inline-flex min-h-11 items-center self-start font-semibold text-link underline underline-offset-[3px] [overflow-wrap:anywhere]">
                    See {s.campaign.name}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="m-0 text-[13px] leading-snug text-ink-muted">{CAMPAIGN_NOTHING_STARTED_NOTE}</p>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Btn variant="ghost" onClick={onClose}>
          Close
        </Btn>
        <Btn variant="pri" href={campaignHref(result.campaign.id)}>
          Open {result.campaign.name}
        </Btn>
      </div>
    </div>
  );
}

/** Everything inside the box. Mounted only while the box is open, so each opening starts fresh and the campaigns are read when it opens. */
function AddToCampaignBody({ companyIds, names, onClose }: { companyIds: readonly string[]; names: Readonly<Record<string, string>>; onClose: (result: CampaignAddResult | null) => void }) {
  const uid = useId();
  const [campaigns, setCampaigns] = useState<CampaignView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<CampaignChannel>("email");
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CampaignAddResult | null>(null);
  const working = useRef(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoadError(null);
    try {
      const list = await campaignApi.list("active");
      if (ticket !== latest.current) return;
      setCampaigns(list.campaigns);
      // With no active campaign the only sensible choice is a new one; with some, the person chooses. A campaign that is gone (archived in another tab) is unchosen.
      setChoice((c) => {
        if (c === "") return list.campaigns.length === 0 ? NEW_CHOICE : "";
        return c === NEW_CHOICE || list.campaigns.some((x) => x.id === c) ? c : "";
      });
    } catch (e) {
      if (ticket === latest.current) setLoadError(e instanceof Error && e.message ? e.message : "The campaigns could not be loaded.");
    }
  }, []);

  useEffect(() => {
    // Fetch when the box opens; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function submit() {
    if (working.current || choice === "") return;
    setFailure(null);
    setNameError(null);
    const making = choice === NEW_CHOICE;
    const check = making ? checkCampaignName(name) : null;
    if (check && !check.ok) {
      setNameError(check.message);
      return;
    }
    working.current = true;
    setBusy(true);
    let target = choice;
    try {
      if (making && check?.ok) {
        const made = await campaignApi.create({ name: check.name, channel });
        // If adding fails below, a retry adds to the campaign that was just made instead of making a second one.
        setCampaigns((list) => [made, ...(list ?? [])]);
        setChoice(made.id);
        target = made.id;
      }
      setResult(await campaignApi.addCompanies(target, companyIds));
    } catch (e) {
      const nameFailed = making && target === NEW_CHOICE;
      const problem = nameFailed ? nameProblem(e) : null;
      if (problem) {
        setNameError(problem);
      } else {
        setFailure(e instanceof Error && e.message ? e.message : "That did not work. Nothing was added. Please try again.");
        // The campaign may have been archived or removed from under you: show what is really there.
        if (!nameFailed) void load();
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  if (result) return <AddResultPanel result={result} nameOf={(id) => names[id]} onClose={() => onClose(result)} />;
  return (
    <AddToCampaignChooser
      idPrefix={uid}
      count={companyIds.length}
      campaigns={campaigns}
      loadError={loadError}
      choice={choice}
      onChoice={(v) => {
        setChoice(v);
        setFailure(null);
        setNameError(null);
      }}
      name={name}
      onName={(v) => {
        setName(v);
        setNameError(null);
      }}
      channel={channel}
      onChannel={setChannel}
      nameError={nameError}
      failure={failure}
      busy={busy}
      onSubmit={() => void submit()}
      onCancel={() => onClose(null)}
      onRetry={() => void load()}
    />
  );
}

/**
 * "Add to campaign" (CR-015 phase C), shared by the Companies list and a confirmed Discover shortlist. A native modal `<dialog>`: focus stays inside, Escape closes
 * it and focus goes back to the button that opened it. Step one chooses an ACTIVE campaign or makes a new one; step two says what happened in plain words and links
 * to the campaign. `companyIds` is what was ticked (at most 200: the contract's limit); `names` maps ids to names for the "left out" lines. `onClose` gets the result
 * when the call went through (the caller clears its ticks) or null when the person cancelled.
 */
export function AddToCampaignDialog({
  open,
  companyIds,
  names,
  onClose,
}: {
  open: boolean;
  companyIds: readonly string[];
  names: Readonly<Record<string, string>>;
  onClose: (result: CampaignAddResult | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose(null);
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-panel border border-line bg-card p-5 text-ink shadow-lift backdrop:bg-ink/40 sm:p-6"
    >
      <h2 id={titleId} className="m-0 mb-3 text-lg">
        Add to a campaign
      </h2>
      {open ? <AddToCampaignBody companyIds={companyIds} names={names} onClose={onClose} /> : null}
    </dialog>
  );
}
