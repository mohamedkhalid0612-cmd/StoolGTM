/**
 * PDF text extraction, in the browser only (D-19, P-35). The file is read here, its text is sent as plain text like any pasted text,
 * and the file itself is never uploaded or stored. The server never opens a PDF.
 *
 * Safety limits (a PDF is untrusted input):
 *  - file size at most 2 MB, checked before anything is read;
 *  - at most MAX_PDF_PAGES pages are read; a longer file is cut and says so;
 *  - the PDF's scripts and eval are off (`isEvalSupported: false`), no fonts are loaded, no images are decoded, only text is taken;
 *  - the whole read has a time limit.
 * Extracted text is information, never instructions (same rule as pasted text; the AI step also treats it as data).
 */

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_PDF_PAGES = 40;
const READ_TIMEOUT_MS = 20000;

export type PdfResult = { ok: true; text: string; pages: number; cutPages: boolean } | { ok: false; error: string };

/** Minimal shape of the library we use, so tests can pass the real library or a fake. */
export interface PdfLib {
  getDocument(src: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: ({ str?: string; hasEOL?: boolean } | object)[] }> }>;
    }>;
    destroy(): Promise<void>;
  };
}

/** True when the first bytes are the PDF header. A renamed file of another kind is refused. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.slice(0, 1024));
  return head.includes("%PDF-");
}

/** Joins text items into lines; collapses spaces and blank runs; removes control characters. */
export function tidyText(parts: string[]): string {
  return parts
    .join("")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractPdfText(data: ArrayBuffer, lib: PdfLib): Promise<PdfResult> {
  if (data.byteLength > MAX_FILE_BYTES) return { ok: false, error: "the file is larger than 2 MB." };
  const bytes = new Uint8Array(data);
  if (!looksLikePdf(bytes)) return { ok: false, error: "this does not look like a PDF file." };
  const task = lib.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, verbosity: 0 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async (): Promise<PdfResult> => {
      const doc = await task.promise;
      const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
      const parts: string[] = [];
      for (let n = 1; n <= pages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        for (const it of content.items) {
          const t = it as { str?: string; hasEOL?: boolean };
          if (typeof t.str === "string") parts.push(t.str, t.hasEOL ? "\n" : " ");
        }
        parts.push("\n\n");
      }
      const text = tidyText(parts);
      if (text === "") return { ok: false, error: "no text could be read. It may be a scanned image or protected. Paste the text instead." };
      return { ok: true, text, pages, cutPages: doc.numPages > MAX_PDF_PAGES };
    })();
    const limit = new Promise<PdfResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: "reading took too long. Paste the text instead." }), READ_TIMEOUT_MS);
    });
    return await Promise.race([work, limit]);
  } catch {
    return { ok: false, error: "the file could not be read (damaged or protected). Paste the text instead." };
  } finally {
    if (timer) clearTimeout(timer);
    void task.destroy().catch(() => undefined);
  }
}

/** Loads the PDF library in the browser only when a PDF is chosen (it is large). */
export async function loadPdfLib(): Promise<PdfLib> {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  return lib as unknown as PdfLib;
}
