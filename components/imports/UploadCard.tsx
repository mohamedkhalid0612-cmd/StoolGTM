"use client";

import { useId, useState } from "react";
import { FileText, FileUp, Upload } from "lucide-react";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, OPTIONAL_CSV_COLUMNS, REQUIRED_CSV_COLUMNS } from "@/lib/contracts/import";
import type { ImportDetail } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { cx } from "@/lib/ui/cx";
import { formatBytes, inspectCsv, type CsvInspection } from "@/lib/ui/intake";
import { NOT_A_CSV_MESSAGE, isCsvFile } from "@/lib/ui/import-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { Attestation } from "./Attestation";
import { Banner, Btn, FieldLabel, Hint } from "./parts";

interface Picked {
  name: string;
  text: string | null;
  inspection: CsvInspection;
}

function ColumnChips({ title, columns }: { title: string; columns: readonly string[] }) {
  return (
    <div>
      <p className="m-0 mb-1.5 text-[13.5px] font-semibold">{title}</p>
      <ul className="m-0 flex list-none flex-wrap gap-x-1.5 gap-y-1.5 p-0">
        {columns.map((c) => (
          <li key={c}>
            <code className="inline-flex h-[26px] items-center rounded-lg bg-surface-sunken px-2 font-mono text-[12.5px] text-ink">{c}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The upload card (Import choices U1, A2, D1, F2): limits, the columns, the attestation, a "Choose CSV file" button with the
 * file name beside it (no drag and drop), what the browser found in the file, and the Import companies button. The file is read
 * in the browser and checked before anything is sent; it is sent as text inside JSON, never as a file. No confirm dialog: the
 * tick and the button are the confirmation.
 */
export function UploadCard({ onImported }: { onImported: (d: ImportDetail) => void }) {
  const [attested, setAttested] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attestError, setAttestError] = useState<string | undefined>();
  const [inputKey, setInputKey] = useState(0);
  const fileId = useId();
  const hintId = `${fileId}-hint`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setError(null);
    if (!file) return setPicked(null);
    setReading(true);
    try {
      if (!isCsvFile(file.name, file.type)) {
        // Not a CSV (for example an Excel file chosen with "All files"): say so first, with no row count.
        setPicked({ name: file.name, text: null, inspection: { bytes: file.size, rows: 0, columns: [], missingColumns: [], problems: [NOT_A_CSV_MESSAGE] } });
      } else if (file.size > IMPORT_MAX_BYTES) {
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
  const pickerOff = !attested || busy;

  return (
    <BentoCard
      title={
        <span className="inline-flex items-center gap-[9px]">
          <FileUp aria-hidden className="size-5 shrink-0 text-brand" />
          Import a CSV file
        </span>
      }
      description={`CSV files only, up to ${formatBytes(IMPORT_MAX_BYTES)} and ${IMPORT_MAX_ROWS.toLocaleString("en-GB")} rows. The first row must name the columns.`}
      bodyClassName="gap-4"
    >
      <div className="flex flex-col gap-3">
        <ColumnChips title="Required columns" columns={REQUIRED_CSV_COLUMNS} />
        <ColumnChips title="Optional columns" columns={OPTIONAL_CSV_COLUMNS} />
      </div>

      <Attestation
        id="import-attest"
        subject="list"
        checked={attested}
        onChange={(v) => {
          setAttested(v);
          setAttestError(undefined);
        }}
        error={attestError}
      />

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={fileId}>CSV file</FieldLabel>
        <div className={cx("flex min-w-0 flex-wrap items-center gap-3 rounded-[14px] py-1.5 pr-3 pl-1.5", pickerOff ? "bg-surface-sunken" : "bg-surface shadow-[inset_0_0_0_1px_var(--p-line-strong)]")}>
          <input key={inputKey} id={fileId} type="file" accept=".csv,text/csv" disabled={pickerOff} onChange={onFile} aria-describedby={hintId} className="peer sr-only" />
          <label
            htmlFor={fileId}
            className="inline-flex min-h-11 cursor-pointer items-center gap-[7px] rounded-[14px] bg-surface-sunken px-3.5 text-[13.5px] font-semibold text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus peer-disabled:cursor-not-allowed peer-disabled:opacity-45"
          >
            <Upload aria-hidden className="size-4" />
            Choose CSV file
          </label>
          {picked ? <b className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{picked.name}</b> : <span className="text-[13.5px] text-ink-muted">No file chosen</span>}
        </div>
        <Hint id={hintId}>{attested ? "Choose the file from your computer. It is read in your browser and checked before anything is sent." : "Tick the confirmation above to turn on the file picker."}</Hint>
      </div>

      {reading ? (
        <p role="status" className="m-0 text-[13.5px] text-ink-muted">
          Reading the file…
        </p>
      ) : null}

      {picked ? (
        <div role="status" className="flex items-start gap-2.5 rounded-[14px] px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
          <FileText aria-hidden className="mt-px size-[18px] shrink-0 text-brand" />
          <div>
            <b className="block text-sm [overflow-wrap:anywhere]">{picked.name}</b>
            <span className="text-[13px] text-ink-muted">
              Size {formatBytes(picked.inspection.bytes)} of {formatBytes(IMPORT_MAX_BYTES)}
              {picked.text !== null ? ` · ${picked.inspection.rows.toLocaleString("en-GB")}${picked.inspection.rows > IMPORT_MAX_ROWS ? "+" : ""} rows of ${IMPORT_MAX_ROWS.toLocaleString("en-GB")} allowed` : ""}
            </span>
          </div>
        </div>
      ) : null}

      {problems.length > 0 ? (
        <Banner tone="danger" title="This file cannot be imported yet">
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {error ? (
        <Banner tone="danger" title="Import not completed">
          <p>{error}</p>
        </Banner>
      ) : null}

      <div className="pt-1">
        <Btn onClick={() => void send()} loading={busy} disabled={!canSend}>
          {busy ? "Importing…" : "Import companies"}
        </Btn>
      </div>
    </BentoCard>
  );
}
