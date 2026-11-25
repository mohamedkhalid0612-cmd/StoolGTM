/**
 * Offline review of the development AI queue for M4 extraction tasks (WS-SEC M4; NFR-SEC-1/2, decision P-23, CR-004).
 * The queue holds page text (untrusted data) in git-ignored files, works only outside production, and every route that reads a
 * task compares the task's organization with the caller's and answers 404 otherwise. Behavioural tests for the ICP task live in
 * lib/server/dev-ai-queue.test.ts; these tests cover what M4 adds (the extract task) by reading the code and by running the queue.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DevQueueDisabledError, createTask, isTaskId, queueRoot, readTask } from "@/lib/server/dev-ai-queue";

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[\s;,{(])\/\/[^\n]*/gm, "$1");
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : []);
const serverFiles = [...walk(join(process.cwd(), "lib", "server")), ...walk(join(process.cwd(), "app", "api"))].filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));

describe("dev queue: refuses production", () => {
  it("queueRoot throws in production whatever DEV_AI_DIR says; it works in development and test", () => {
    expect(() => queueRoot({ NODE_ENV: "production" })).toThrowError(DevQueueDisabledError);
    expect(() => queueRoot({ NODE_ENV: "production", DEV_AI_DIR: "/tmp/x" })).toThrowError(DevQueueDisabledError);
    expect(queueRoot({ NODE_ENV: "development" })).toMatch(/\.dev-ai$/);
    expect(queueRoot({ NODE_ENV: "test", DEV_AI_DIR: "/tmp/x" })).toBe(path.resolve("/tmp/x"));
  });
  it("no code outside the queue module builds its own .dev-ai path or reads a task file directly", () => {
    for (const f of serverFiles.filter((x) => !x.endsWith("dev-ai-queue.ts"))) {
      const text = strip(readFileSync(f, "utf8"));
      expect(text, f).not.toMatch(/\.dev-ai|DEV_AI_DIR/);
    }
  });
  it("the queue folder is git-ignored (it holds page text) and the page text never goes to the database or a log", () => {
    expect(readFileSync(join(process.cwd(), ".gitignore"), "utf8")).toMatch(/^\.dev-ai\/?$/m);
    const q = strip(readFileSync(join(process.cwd(), "lib", "server", "dev-ai-queue.ts"), "utf8"));
    const logCalls = [...q.matchAll(/logEvent\(root, \{([^}]*)\}\)/g)].map((m) => m[1]);
    expect(logCalls.length).toBeGreaterThan(0);
    // a log event may count pages (`pages: ....length`) but never carry their text, the prompts or a snippet
    for (const body of logCalls.map((b) => b.replace(/\bpages:\s*[\w.]+\.length/g, ""))) expect(body, body).not.toMatch(/\b(text|pages|user_message|system|snippet|markdown)\b\s*[:,}]/);
  });
});

describe("dev queue: another organization's task is 404", () => {
  it("every non-test file that reads a task compares its organization with the caller's and answers not found", () => {
    const readers = serverFiles.filter((f) => /\breadTask\s*\(/.test(strip(readFileSync(f, "utf8"))) && !f.endsWith("dev-ai-queue.ts"));
    expect(readers.length).toBeGreaterThan(0);
    for (const f of readers) {
      const text = strip(readFileSync(f, "utf8"));
      expect(text, f).toMatch(/task\.org_id\s*!==\s*ctx\.org\.id/);
      expect(text, f).toMatch(/notFound\(\)/);
      // the comparison happens before the task is used to read an answer
      expect(text.indexOf("task.org_id"), f).toBeLessThan(text.indexOf("readResult("));
    }
  });
  it("a task id that is not a UUID (path traversal) is never read from disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "dev-queue-m4-"));
    try {
      for (const bad of ["../secrets", "..\\..\\.env", "a/b", "", "not-a-uuid", "00000000-0000-4000-8000-00000000000g"]) {
        expect(isTaskId(bad), bad).toBe(false);
        expect(readTask(dir, bad), bad).toBeNull();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("a task for organization A is stored with its organization id and the page text only in the queue folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "dev-queue-m4-"));
    try {
      const id = "11111111-2222-4333-8444-555555555555";
      createTask(dir, {
        id, kind: "icp", prompt_version: "test", org_id: "org-a", user_id: "u", website: "a.example", domain: "a.example",
        system: "S", user_message: "U", response_schema: {}, input: { siteDomain: "a.example", pages: [{ url: "https://a.example/", text: "PAGE-TEXT-MARKER" }], today: "2026-11-25" }, pages_read: 1, warnings: [],
      });
      expect(readTask(dir, id)?.org_id).toBe("org-a");
      const events = readFileSync(join(dir, "logs", "events.jsonl"), "utf8");
      expect(events).not.toContain("PAGE-TEXT-MARKER"); // the event log holds counts, not page text
      expect(events).toContain("org-a");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
