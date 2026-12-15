"use client";

import { useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { CAMPAIGN_NOTHING_STARTED_NOTE, type CampaignChannel, type CampaignView } from "@/lib/contracts/campaign";
import { ApiClientError } from "@/lib/ui/api";
import { campaignApi } from "@/lib/ui/api-campaign";
import { CAMPAIGN_CHANNEL_NOTE, CAMPAIGN_CHANNEL_OPTIONS, checkCampaignName } from "@/lib/ui/campaign";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)] placeholder:text-ink-muted";
const LABEL = "text-[13px] font-semibold text-ink";

/**
 * The two fields that make a campaign: its name and its channel. The Campaigns page and the "Add to campaign" box both use them. The error under the name is the
 * server's own sentence (a name already in use) or the contract's (empty, too long), shown as an alert and tied to the box with `aria-describedby`.
 */
export function NewCampaignFields({
  idPrefix,
  name,
  onName,
  channel,
  onChannel,
  error,
  disabled,
  inputRef,
}: {
  idPrefix: string;
  name: string;
  onName: (v: string) => void;
  channel: CampaignChannel;
  onChannel: (v: CampaignChannel) => void;
  error: string | null;
  disabled?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const nameId = `${idPrefix}-name`;
  const errorId = `${idPrefix}-name-error`;
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <label htmlFor={nameId} className={LABEL}>
          Campaign name
        </label>
        <input
          ref={inputRef}
          id={nameId}
          type="text"
          value={name}
          onChange={(e) => onName(e.target.value)}
          disabled={disabled}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={INPUT}
        />
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <SegmentedControl<CampaignChannel> legend="Channel" showLegend name={`${idPrefix}-channel`} wrap value={channel} onChange={onChannel} options={CAMPAIGN_CHANNEL_OPTIONS} disabled={disabled} />
    </>
  );
}

/** The message a refused create or rename says under the name: the server's sentence for a used name, or the contract's. Null when it is another kind of failure. */
export function nameProblem(e: unknown): string | null {
  if (!(e instanceof ApiClientError)) return null;
  if (e.fields.name) return e.fields.name;
  return e.status === 409 ? e.message : null;
}

/**
 * The New campaign card of the Campaigns page (Reviewer and Admin only: the server's `can_create`). A name and a channel, then Create campaign. The name is
 * checked here for length and by the server for use (without regard to case); a refusal shows the server's sentence under the name and keeps what was typed.
 * Making a campaign adds no company, starts no research and writes no message.
 */
export function NewCampaignForm({ onCreated }: { onCreated: (campaign: CampaignView) => void }) {
  const uid = useId();
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<CampaignChannel>("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const working = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (working.current) return;
    setFailure(null);
    const check = checkCampaignName(name);
    if (!check.ok) {
      setError(check.message);
      input.current?.focus();
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const made = await campaignApi.create({ name: check.name, channel });
      setName("");
      onCreated(made);
    } catch (err) {
      const problem = nameProblem(err);
      if (problem) {
        setError(problem);
        input.current?.focus();
      } else {
        setFailure(err instanceof Error && err.message ? err.message : "The campaign could not be made. Please try again.");
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${uid}-h`} className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card sm:p-6">
      <h2 id={`${uid}-h`} className="m-0 text-card-title font-medium text-ink">
        New campaign
      </h2>
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3 md:flex-row md:items-end">
        <NewCampaignFields idPrefix={uid} name={name} onName={(v) => { setName(v); setError(null); }} channel={channel} onChannel={setChannel} error={error} disabled={busy} inputRef={input} />
        <Btn type="submit" variant="pri" loading={busy} className="max-md:w-full md:self-end">
          <Plus aria-hidden className="size-4" />
          Create campaign
        </Btn>
      </form>
      {failure ? (
        <Banner tone="danger" title="No campaign was made">
          {failure}
        </Banner>
      ) : null}
      <p className="m-0 text-[13px] leading-snug text-ink-muted">
        {CAMPAIGN_NOTHING_STARTED_NOTE} {CAMPAIGN_CHANNEL_NOTE}
      </p>
    </section>
  );
}
