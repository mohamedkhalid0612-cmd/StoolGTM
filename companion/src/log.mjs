/**
 * The program's log lines. A task line carries ONLY the task kind, the task id, a state and a code: never a name, a profile link, a message text, a token, a hash or any text from a page or
 * from an error (an error message from the browser holds addresses, so errors are reduced to a fixed code before they get anywhere near a log).
 */

const TIME = (now) => now().toISOString().slice(11, 19);
const SAFE_WORD = /^[A-Za-z0-9_-]{1,64}$/;

/** A word that is safe to print: letters, digits, underscore, hyphen, at most 64 characters. Anything else becomes "?". */
export const safeWord = (value) => (typeof value === "string" && SAFE_WORD.test(value) ? value : "?");

/**
 * @param {(line: string) => void} write
 * @param {() => Date} [now]
 */
export function makeLogger(write, now = () => new Date()) {
  return {
    /** `12:00:01 MESSAGE task=<id> state=CLAIMED code=DELIVERED` */
    task(kind, taskId, state, code) {
      write(`${TIME(now)} ${safeWord(kind)} task=${safeWord(taskId)} state=${safeWord(state)}${code === undefined || code === null ? "" : ` code=${safeWord(code)}`}`);
    },
    /** `12:00:01 MATCHES connectButton=1 pendingButton=0`: how many elements matched each name (names of the fixed list, numbers only). */
    matches(counts) {
      const parts = Object.entries(counts).map(([name, n]) => `${safeWord(name)}=${Number.isInteger(n) && n >= 0 && n < 100000 ? n : "?"}`);
      write(`${TIME(now)} MATCHES ${parts.join(" ")}`);
    },
    /** A fixed program message (never built from data). */
    info(message) {
      write(`${TIME(now)} ${message}`);
    },
  };
}
