import { describe, expect, it } from "vitest";
import { extractPdfText, looksLikePdf, tidyText, MAX_FILE_BYTES, type PdfLib } from "./pdf-text";

/** A tiny one-page PDF with the given text (xref offsets computed). */
function makePdf(text: string): ArrayBuffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 20 100 Td (${text}) Tj ET\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out).buffer as ArrayBuffer;
}

async function lib(): Promise<PdfLib> {
  return (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfLib;
}

describe("PDF text extraction (browser-side, D-19)", () => {
  it("reads the text of a real PDF", async () => {
    const r = await extractPdfText(makePdf("We build websites for dentists"), await lib());
    expect(r.ok && r.text).toContain("We build websites for dentists");
    expect(r.ok && r.pages).toBe(1);
  });

  it("refuses a file over 2 MB before reading it", async () => {
    const r = await extractPdfText(new ArrayBuffer(MAX_FILE_BYTES + 1), await lib());
    expect(r).toMatchObject({ ok: false });
  });

  it("refuses a file that is not a PDF, even if renamed", async () => {
    const r = await extractPdfText(new TextEncoder().encode("MZ this is an exe").buffer as ArrayBuffer, await lib());
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/not look like a PDF/) });
  });

  it("a damaged PDF gives a plain message, never a crash", async () => {
    const r = await extractPdfText(new TextEncoder().encode("%PDF-1.4\n garbage garbage").buffer as ArrayBuffer, await lib());
    expect(r.ok).toBe(false);
  });

  it("a PDF with no text (a scan) says so", async () => {
    const r = await extractPdfText(makePdf(""), await lib());
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/no text/) });
  });

  it("asks the library to run no scripts and no eval", async () => {
    let seen: Record<string, unknown> = {};
    const fake: PdfLib = {
      getDocument(src) {
        seen = src;
        return { promise: Promise.reject(new Error("x")), destroy: async () => undefined };
      },
    };
    await extractPdfText(makePdf("a"), fake);
    expect(seen).toMatchObject({ isEvalSupported: false, enableXfa: false });
  });

  it("a long PDF is cut at the page limit and says so", async () => {
    const fake: PdfLib = {
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 500,
          getPage: async () => ({ getTextContent: async () => ({ items: [{ str: "page text", hasEOL: true }] }) }),
        }),
        destroy: async () => undefined,
      }),
    };
    const r = await extractPdfText(makePdf("a"), fake);
    expect(r).toMatchObject({ ok: true, pages: 40, cutPages: true });
  });

  it("looksLikePdf and tidyText", () => {
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("hello"))).toBe(false);
    expect(tidyText(["a\u0000b", "  c\n\n\n\nd"])).toBe("a b c\n\nd");
  });
});
