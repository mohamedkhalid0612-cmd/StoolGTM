/**
 * Public sources panel logic that does not depend on React (CR-008 Phase 1). Owner: WS-FE.
 * Everything here handles UNTRUSTED text (titles, snippets, URLs from a search result or a website): it is only ever shown as text,
 * and a URL becomes a link only when it passes `safeHref`.
 */
import type { Mention, MentionPlatform, SocialLink } from "@/lib/contracts/mentions";

/** Display order of the groups: the company's own social pages first, then news, then the rest of the web. */
export const PLATFORM_ORDER: readonly MentionPlatform[] = ["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE", "NEWS", "WEB"];

export const PLATFORM_LABELS: Record<MentionPlatform, string> = {
  LINKEDIN: "LinkedIn",
  INSTAGRAM: "Instagram",
  X: "X",
  FACEBOOK: "Facebook",
  YOUTUBE: "YouTube",
  NEWS: "News",
  WEB: "Web",
};

export function platformLabel(p: MentionPlatform): string {
  return PLATFORM_LABELS[p] ?? "Web";
}

/** The URL as an href only when it is a plain http(s) URL; anything else (javascript:, data:, relative, malformed) gives null. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** The host of a URL for display (no path, query or credentials), or null when it is not a usable http(s) URL. */
export function hostOf(url: string): string | null {
  const href = safeHref(url);
  if (!href) return null;
  return new URL(href).hostname.replace(/^www\./, "");
}

/** host and path of a URL without query or fragment, for a link's visible text ("linkedin.com/company/acme"); null when not http(s). */
export function displayUrl(url: string): string | null {
  const href = safeHref(url);
  if (!href) return null;
  const u = new URL(href);
  return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
}

export interface MentionGroup {
  platform: MentionPlatform;
  label: string;
  mentions: Mention[];
}

/** Groups by platform in PLATFORM_ORDER; empty groups are left out; within a group the server's order is kept. */
export function groupMentions(mentions: readonly Mention[]): MentionGroup[] {
  return PLATFORM_ORDER.map((platform) => ({ platform, label: platformLabel(platform), mentions: mentions.filter((m) => m.platform === platform) })).filter((g) => g.mentions.length > 0);
}

/** Social links in PLATFORM_ORDER, the server's order kept within a platform; each with its safe href (null: shown as text, not clickable). */
export function orderSocialLinks(links: readonly SocialLink[]): Array<SocialLink & { href: string | null; label: string }> {
  return PLATFORM_ORDER.flatMap((p) => links.filter((l) => l.platform === p)).map((l) => ({ ...l, href: safeHref(l.url), label: platformLabel(l.platform) }));
}

/** "3 mentions" / "1 mention". */
export function countLabel(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export type PublicSourcesView = "skipped" | "empty" | "content";

/** What to show for a loaded list: skipped (the step did not run), nothing found, or the content. */
export function viewFor(list: { searched: boolean; social_links: readonly unknown[]; mentions: readonly unknown[] }): PublicSourcesView {
  if (list.mentions.length === 0 && list.social_links.length === 0) return list.searched ? "empty" : "skipped";
  return "content";
}

export const SKIPPED_FALLBACK = "Public search was not run for this company.";
