/**
 * Offline mirror of the database rule private.cr008_url_problem() (supabase/migrations/*_sec_cr008_mentions_guard.sql), owner WS-SEC.
 * It exists so the rule can be tested without a database (tests/security/mentions-cr008.test.ts runs the same cases against this function and
 * checks that the SQL file still holds every pattern). It is NOT used by the product: the classifier of the mentions step is WS-AI's code;
 * this is the independent second opinion that the tests use to check WS-AI's fixtures and the database guard agree.
 */
export type UrlPlatform = "LINKEDIN" | "INSTAGRAM" | "X" | "FACEBOOK" | "YOUTUBE" | "NEWS" | "WEB";

const SOCIAL: [Exclude<UrlPlatform, "NEWS" | "WEB">, RegExp][] = [
  ["LINKEDIN", /(^|\.)linkedin\.com$/],
  ["INSTAGRAM", /(^|\.)instagram\.com$/],
  ["X", /(^|\.)(x|twitter)\.com$/],
  ["FACEBOOK", /(^|\.)facebook\.com$/],
  ["YOUTUBE", /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/],
];

/** Returns the reason a URL must not be stored for this platform label, or null when it may be stored. */
export function urlProblem(url: string | null | undefined, platform: UrlPlatform): string | null {
  if (!url || url.trim().length === 0) return "the url is empty";
  if (url.length > 2000) return "the url is longer than 2000 characters";
  const u = url.toLowerCase();
  if (!/^https?:\/\/[^\s\x00-\x1f\x7f]+$/.test(u)) return "the url must be http or https without spaces";
  const host = (/^https?:\/\/(?:[^/?#@]*@)?([^/?#:@]+)/.exec(u)?.[1] ?? "").replace(/\.+$/, "");
  if (!host) return "the url has no host";
  let path = /^https?:\/\/[^/?#]*(\/[^?#]*)/.exec(u)?.[1] ?? "/";
  for (let i = 0; i < 40 && /%[2-7][0-9a-f]/.test(path); i++) {
    const hex = /%([2-7][0-9a-f])/.exec(path)![1];
    path = path.split(`%${hex}`).join(String.fromCharCode(parseInt(hex, 16)));
  }
  path = path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  const social = SOCIAL.find(([, re]) => re.test(host))?.[0] ?? null;

  if (platform !== "NEWS" && platform !== "WEB") {
    if (social !== platform) return "the url is not on the host of its platform";
  } else if (social) return "a social page needs a social platform label";

  const personal = "a personal profile or post is never stored";
  if (social === "LINKEDIN" && /^\/(in|pub|posts|feed|pulse|groups)(\/|$)/.test(path)) return personal;
  if (social === "X" && (/^\/[^/]+\/status(es)?(\/|$)/.test(path) || /^\/i\//.test(path))) return personal;
  if (social === "INSTAGRAM" && (/^\/(p|reel|reels|stories|tv)(\/|$)/.test(path) || /^\/[^/]+\/(p|reel|reels|tv)(\/|$)/.test(path))) return personal;
  if (social === "FACEBOOK" && (/^\/(people|groups)(\/|$)/.test(path) || /^\/profile\.php/.test(path))) return personal;
  if (social === "YOUTUBE" && (/(^|\.)youtu\.be$/.test(host) || /^\/(watch|shorts|user)(\/|$)/.test(path))) return personal;
  return null;
}
