"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { ShieldOff, UserCheck } from "lucide-react";
import type { ListEntry, ListEntryType, ListUploadResult } from "@/lib/contracts/company";
import { api } from "@/lib/ui/api";
import { parseListValues } from "@/lib/ui/intake";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { StatGrid, StatTile } from "@/components/ui/Stats";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { INPUT_CLASS, TextAreaField, TextField } from "@/components/ui/Field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";

type Kind = "suppression" | "clients";

const COPY: Record<Kind, { title: string; intro: string; icon: typeof ShieldOff; empty: string; warn?: string }> = {
  suppression: {
    title: "Do-not-contact list",
    intro: "Domains and email addresses you must never research or message. A domain also covers its subdomains.",
    icon: ShieldOff,
    empty: "Nothing on this list yet.",
    warn: "Companies that match are marked Suppressed at once. Queued research for them is cancelled and drafts that were not exported are voided.",
  },
  clients: {
    title: "Existing clients",
    intro: "Domains of companies that already buy from you. They are imported for the record but never researched or messaged.",
    icon: UserCheck,
    empty: "Nothing on this list yet.",
  },
};

function UploadForm({ kind, onUploaded }: { kind: Kind; onUploaded: (r: ListUploadResult) => void }) {
  const [text, setText] = useState("");
  const [type, setType] = useState<ListEntryType>("domain");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useId();
  const fileId = `${base}-file`;
  const typeId = `${base}-type`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const body = await file.text();
      setText((t) => [t.trim(), body.trim()].filter(Boolean).join("\n"));
      setError(undefined);
    } catch {
      setFormError("We could not read that file.");
    }
    e.target.value = "";
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const values = parseListValues(text);
    if (values.length === 0) {
      setError("Add at least one value, one per line");
      return void document.getElementById(`${base}-text`)?.focus();
    }
    if (values.length > 5000) {
      setError("A single upload can hold up to 5,000 values. Split the list and upload it in parts.");
      return void document.getElementById(`${base}-text`)?.focus();
    }
    setBusy(true);
    try {
      const input = { values, type, ...(reason.trim() ? { reason: reason.trim() } : {}) };
      const result = await (kind === "suppression" ? api.uploadSuppression(input) : api.uploadClients(input));
      onUploaded(result);
      setText("");
      setReason("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The upload did not finish. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4 border-t border-line pt-4">
      <h3 className="text-base font-medium">Add values</h3>
      {kind === "suppression" ? <p className="text-sm text-muted-aa">{COPY.suppression.warn}</p> : null}
      {formError ? <Alert tone="danger" title="Not added">{formError}</Alert> : null}
      <TextAreaField
        id={`${base}-text`}
        label="Values, one per line"
        hint={kind === "suppression" ? "For example harborsupply.example or name@example.com" : "For example harborsupply.example"}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        error={error}
        spellCheck={false}
        rows={5}
      />
      <div className="space-y-1.5">
        <label htmlFor={fileId} className="block text-sm font-medium text-ink">
          Or load values from a text or CSV file (optional)
        </label>
        <input id={fileId} type="file" accept=".txt,.csv,text/plain,text/csv" onChange={onFile} className={`${INPUT_CLASS} py-2 text-sm`} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {kind === "suppression" ? (
          <div className="space-y-1.5">
            <label htmlFor={typeId} className="block text-sm font-medium text-ink">
              These values are
            </label>
            <select id={typeId} value={type} onChange={(e) => setType(e.target.value as ListEntryType)} className={INPUT_CLASS}>
              <option value="domain">Domains</option>
              <option value="email">Email addresses</option>
            </select>
          </div>
        ) : null}
        <TextField label="Reason (optional)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
      </div>
      <Button type="submit" loading={busy}>
        Add to list
      </Button>
    </form>
  );
}

function ListCard({ kind }: { kind: Kind }) {
  const { isAdmin } = useSession();
  const copy = COPY[kind];
  const Icon = copy.icon;
  const [entries, setEntries] = useState<ListEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ListUploadResult | null>(null);
  const [pending, setPending] = useState<ListEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const headingId = `${kind}-heading`;

  const load = useCallback(async () => {
    setError(null);
    try {
      setEntries((await (kind === "suppression" ? api.listSuppression() : api.listClients())).entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [kind]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function confirmRemove() {
    if (!pending) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await (kind === "suppression" ? api.removeSuppression(pending.id) : api.removeClient(pending.id));
      setEntries((l) => (l ?? []).filter((e) => e.id !== pending.id));
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : "We could not remove that entry.");
    } finally {
      setRemoving(false);
      setPending(null);
    }
  }

  return (
    <Card aria-labelledby={headingId} className="space-y-4">
      <div>
        <h2 id={headingId} className="flex items-center gap-2 text-lg">
          <Icon aria-hidden className="size-5 text-secondary" />
          {copy.title}
          {entries ? <span className="text-sm font-normal text-muted-aa">({entries.length})</span> : null}
        </h2>
        <p className="mt-1 text-sm text-muted-aa">{copy.intro}</p>
      </div>
      {entries && entries.length > 0 ? (
        <StatGrid className="lg:grid-cols-3!">
          <StatTile part={{ key: "all", label: "entries", count: entries.length, highlight: true }} />
          <StatTile part={{ key: "domain", label: "domains", count: entries.filter((e) => e.type === "domain").length }} />
          <StatTile part={{ key: "email", label: "email addresses", count: entries.filter((e) => e.type === "email").length }} />
        </StatGrid>
      ) : null}

      {result ? (
        <Alert tone="success" title="List updated">
          Added {result.added}. Skipped {result.skipped_invalid} that were not valid and {result.skipped_existing} that were already listed.
          {kind === "suppression" ? ` ${result.companies_suppressed} ${result.companies_suppressed === 1 ? "company was" : "companies were"} moved to Suppressed.` : ""}
        </Alert>
      ) : null}
      {removeError ? <Alert tone="danger" title="Not removed">{removeError}</Alert> : null}

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : entries === null ? (
        <div role="status" aria-label={`Loading ${copy.title}`}>
          <Skeleton className="h-24" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState icon={Icon} title={copy.empty}>
          {isAdmin ? "Add values below." : "An admin can add values."}
        </EmptyState>
      ) : (
        <div tabIndex={0} role="region" aria-label={copy.title} className="relative overflow-x-auto rounded-control border border-line">
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <caption className="sr-only">{copy.title}: each value with its type, reason and the date it was added</caption>
            <thead className="bg-background text-ink">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Value</th>
                <th scope="col" className="px-3 py-2 font-medium">Type</th>
                <th scope="col" className="px-3 py-2 font-medium">Reason</th>
                <th scope="col" className="px-3 py-2 font-medium">Added</th>
                {isAdmin ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    <span className="sr-only">Remove</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-t border-line align-middle">
                  <th scope="row" className="px-3 py-2 font-medium break-all text-ink">{e.value}</th>
                  <td className="px-3 py-2 text-ink">{e.type === "domain" ? "Domain" : "Email"}</td>
                  <td className="px-3 py-2 text-ink">{e.reason ?? <span className="text-muted-aa">None</span>}</td>
                  <td className="px-3 py-2 text-ink">{new Date(e.added_at).toLocaleDateString("en-GB")}</td>
                  {isAdmin ? (
                    <td className="px-3 py-2">
                      <Button variant="ghost" className="text-danger" onClick={() => setPending(e)}>
                        Remove<span className="sr-only"> {e.value}</span>
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isAdmin ? (
        <UploadForm
          kind={kind}
          onUploaded={(r) => {
            setResult(r);
            void load();
          }}
        />
      ) : (
        <p className="border-t border-line pt-4 text-sm text-muted-aa">Only an admin can add or remove values.</p>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={`Remove ${pending?.value ?? "this entry"}?`}
        confirmLabel="Remove entry"
        busy={removing}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setPending(null)}
      >
        {kind === "suppression"
          ? "Future imports of this value will no longer be stopped. Companies already marked Suppressed stay that way until a person changes them."
          : "Future imports of this value will no longer be stopped as an existing client."}{" "}
        The removal is recorded with your name.
      </ConfirmDialog>
    </Card>
  );
}

/** Suppression list and existing-client list. Everyone can read them; only admins change them. */
export function ListsView() {
  return (
    <FadeIn>
      <PageHeader title="Lists" description="Two lists keep the wrong companies out of research. Every import is checked against both before anything else happens." />
      <div className="space-y-4">
        <ListCard kind="suppression" />
        <ListCard kind="clients" />
      </div>
    </FadeIn>
  );
}
