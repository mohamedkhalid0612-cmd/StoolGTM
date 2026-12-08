"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { FileUp, History, PenLine } from "lucide-react";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, OPTIONAL_CSV_COLUMNS, REQUIRED_CSV_COLUMNS } from "@/lib/contracts/import";
import type { ImportDetail, ImportSummary } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { formatBytes, inspectCsv, type CsvInspection } from "@/lib/ui/intake";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { SummaryCard, type StatPart } from "@/components/ui/Stats";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { Attestation } from "./Attestation";
import { ImportCounts, ImportSummaryView } from "./ImportSummaryView";

interface Picked {
  name: string;
  text: string | null;
  inspection: CsvInspection;
}

function UploadCard({ onImported }: { onImported: (d: ImportDetail) => void }) {
  const [attested, setAttested] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attestError, setAttestError] = useState<string | undefined>();
  const [inputKey, setInputKey] = useState(0);
  const fileId = useId();
  const hintId = `${fileId}-hint`;
  const fileInput = useRef<HTMLInputElement>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError(null);
    if (!file) return setPicked(null);
    setReading(true);
    try {
      if (file.size > IMPORT_MAX_BYTES) {
        // Too big to read: say so now instead of loading it into memory.
        setPicked({ name: file.name, text: null, inspection: { bytes: file.size, rows: 0, columns: [], missingColumns: [], problems: [`The file is ${formatBytes(file.size)}. The limit is ${formatBytes(IMPORT_MAX_BYTES)}.`] } });
      } else {
        const text = await file.text(); // read in the browser as text; it is sent as JSON, never as a file
        setPicked({ name: file.name, text, inspection: inspectCsv(text, file.size) });
      }
    } catch {
      setPicked(null);
      setError("We could not read that file. Check it is a plain CSV file and try again.");
    } finally {
      setReading(false);
    }
  }

  async function send() {
    if (!attested) {
      setAttestError("Tick the box to confirm the list may be used before importing");
      return;
    }
    if (!picked?.text) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createImport({ file_name: picked.name, csv: picked.text, attested: true });
      const detail = await api.getImport(created.id);
      onImported(detail);
      setPicked(null);
      setAttested(false);
      setInputKey((k) => k + 1);
    } catch (err) {
      if (err instanceof ApiClientError && err.fields.attested) setAttestError(err.fields.attested);
      setError(err instanceof Error ? err.message : "The import did not finish. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const problems = picked?.inspection.problems ?? [];
  const canSend = attested && picked?.text != null && problems.length === 0 && !reading;

  return (
    <Card aria-labelledby="upload-heading" className="space-y-5">
      <div>
        <h2 id="upload-heading" className="flex items-center gap-2 text-lg">
          <FileUp aria-hidden className="size-5 text-secondary" />
          Import a CSV file
        </h2>
        <p className="mt-1 text-sm text-muted-aa">
          CSV files only, up to {formatBytes(IMPORT_MAX_BYTES)} and {IMPORT_MAX_ROWS.toLocaleString("en-GB")} rows. The first row must name the columns.
        </p>
      </div>

      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium text-ink">Required columns</p>
          <p className="mt-1 text-muted-aa">
            {REQUIRED_CSV_COLUMNS.map((c) => (
              <code key={c} className="mr-1.5 inline-block rounded bg-line px-1.5 py-0.5 text-ink">
                {c}
              </code>
            ))}
          </p>
        </div>
        <div>
          <p className="font-medium text-ink">Optional columns</p>
          <p className="mt-1 text-muted-aa">
            {OPTIONAL_CSV_COLUMNS.map((c) => (
              <code key={c} className="mr-1.5 inline-block rounded bg-line px-1.5 py-0.5 text-ink">
                {c}
              </code>
            ))}
          </p>
        </div>
      </div>

      <Attestation id="import-attest" subject="list" checked={attested} onChange={(v) => { setAttested(v); setAttestError(undefined); }} error={attestError} />

      <div className="space-y-1.5">
        <label htmlFor={fileId} className="block text-sm font-medium text-ink">
          CSV file
        </label>
        <input
          key={inputKey}
          ref={fileInput}
          id={fileId}
          type="file"
          accept=".csv,text/csv"
          disabled={!attested || busy}
          onChange={onFile}
          aria-describedby={hintId}
          className="block min-h-11 w-full rounded-control border border-muted bg-card px-3 py-2 text-sm text-ink file:mr-3 file:rounded-control file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white disabled:cursor-not-allowed disabled:bg-background disabled:text-muted-aa disabled:file:bg-muted"
        />
        <p id={hintId} className="text-sm text-muted-aa">
          {attested ? "Choose the file from your computer. It is read in your browser and checked before anything is sent." : "Tick the confirmation above to turn on the file picker."}
        </p>
      </div>

      {reading ? (
        <p role="status" className="text-sm text-muted-aa">
          Reading the file…
        </p>
      ) : null}

      {picked ? (
        <div className="rounded-control border border-line p-4 text-sm" role="status">
          <p className="font-medium text-ink">{picked.name}</p>
          <p className="mt-1 text-muted-aa">
            Size {formatBytes(picked.inspection.bytes)} of {formatBytes(IMPORT_MAX_BYTES)}
            {picked.text !== null ? ` · ${picked.inspection.rows.toLocaleString("en-GB")}${picked.inspection.rows > IMPORT_MAX_ROWS ? "+" : ""} rows of ${IMPORT_MAX_ROWS.toLocaleString("en-GB")} allowed` : ""}
          </p>
        </div>
      ) : null}

      {problems.length > 0 ? (
        <Alert tone="danger" title="This file cannot be imported yet">
          <ul className="list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="danger" title="Import not completed">
          {error}
        </Alert>
      ) : null}

      <Button onClick={() => void send()} loading={busy} disabled={!canSend}>
        {busy ? "Importing…" : "Import companies"}
      </Button>
    </Card>
  );
}

function RecentImports({ imports }: { imports: ImportSummary[] }) {
  return (
    <section aria-labelledby="recent-heading" className="space-y-3">
      <h2 id="recent-heading" className="flex items-center gap-2 text-lg">
        <History aria-hidden className="size-5 text-secondary" />
        Earlier imports
      </h2>
      <ul className="space-y-3">
        {imports.map((i) => (
          <Card as="li" key={i.id} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 font-medium text-ink">{i.file_name ?? "Manual import"}</p>
              <p className="text-sm text-muted-aa">{new Date(i.created_at).toLocaleString("en-GB")}</p>
            </div>
            <ImportCounts counts={i.counts} />
            <Link href={`/import/${encodeURIComponent(i.id)}`} className="inline-block text-sm font-medium text-secondary underline">
              See every row<span className="sr-only"> of {i.file_name ?? "this import"}</span>
            </Link>
          </Card>
        ))}
      </ul>
    </section>
  );
}

/** Every row from every import so far, by what the checks did (pages polish 2026-12-03). Sums of the server's counts only. */
function ImportTotals({ imports }: { imports: readonly ImportSummary[] }) {
  const sum = (k: keyof ImportSummary["counts"]) => imports.reduce((n, i) => n + i.counts[k], 0);
  const parts: StatPart[] = [
    { key: "accepted", label: "added", count: sum("accepted"), swatch: "bg-accent", highlight: true },
    { key: "on_hold", label: "on hold", count: sum("on_hold"), swatch: "bg-[#f3d9a4]" },
    { key: "duplicate", label: "duplicates", count: sum("duplicate"), swatch: "bg-[#93aa9d]" },
    { key: "blocked", label: "do-not-contact or existing client", count: sum("suppressed") + sum("blocked_existing_client"), swatch: "bg-muted-aa" },
    { key: "invalid", label: "rows with missing or wrong data", count: sum("rejected_invalid"), swatch: "bg-[#c9d6cd]" },
  ];
  return (
    <SummaryCard
      title={`${sum("total").toLocaleString("en-GB")} rows from ${imports.length} ${imports.length === 1 ? "import" : "imports"}`}
      parts={parts}
      bar
      barLabel="Rows by result"
    />
  );
}

/** Import page: attestation, file picker with limits, summary, earlier imports (FR-IMP-1, 4, 5, 6). */
export function ImportView() {
  const { me } = useSession();
  const canImport = can(me?.roles, "import");
  const [imports, setImports] = useState<ImportSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<ImportDetail | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setImports((await api.listImports()).imports);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    if (latest) summaryRef.current?.focus();
  }, [latest]);

  const earlier = (imports ?? []).filter((i) => i.id !== latest?.id);

  return (
    <FadeIn>
      <PageHeader
        title="Import companies"
        description="Companies come into StoolGTM only from a list you confirm you may use. Every row is checked for missing data, duplicates, your do-not-contact list and your existing clients."
        action={
          canImport ? (
            <Link href="/import/manual" className="inline-flex min-h-11 items-center gap-2 rounded-control border border-line bg-card px-4 text-sm font-medium text-primary no-underline hover:border-primary">
              <PenLine aria-hidden className="size-4" />
              Add one company by hand
            </Link>
          ) : undefined
        }
      />
      <div className="space-y-4">
        {imports && imports.length > 0 ? <ImportTotals imports={imports} /> : null}
        {canImport ? (
          <UploadCard
            onImported={(d) => {
              setLatest(d);
              void load();
            }}
          />
        ) : (
          <Alert tone="info" title="Researchers and admins import companies">
            Your role can look at earlier imports below. Ask an admin if you need to import a list.
          </Alert>
        )}

        {latest ? (
          <div ref={summaryRef} tabIndex={-1} role="region" aria-label="Result of the import you just ran" className="outline-none">
            <ImportSummaryView detail={latest} />
          </div>
        ) : null}

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : imports === null ? (
          <div role="status" aria-label="Loading earlier imports" className="space-y-3">
            <Skeleton className="h-28" />
          </div>
        ) : earlier.length > 0 ? (
          <RecentImports imports={earlier} />
        ) : latest ? null : (
          <EmptyState icon={FileUp} title="No imports yet">
            When you import a list, the result for every row appears here and stays available later.
          </EmptyState>
        )}
      </div>
    </FadeIn>
  );
}
