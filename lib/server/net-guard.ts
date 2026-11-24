/**
 * Server-side request forgery guard (CR-003). The user types a website address and our server fetches robots.txt from it,
 * so the host must be a real public internet host: never localhost, a private network, a link-local or metadata address.
 * Node only (uses DNS). The page fetches themselves go through Firecrawl; this guard protects our own request.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True when the address is on the public internet (not private, loopback, link-local, CGNAT, multicast or reserved). */
export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false; // multicast and reserved
    return true;
  }
  if (kind === 6) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return false;
    if (v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return false; // link-local
    if (v.startsWith("fc") || v.startsWith("fd")) return false; // unique local
    if (v.startsWith("ff")) return false; // multicast
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPublicIp(mapped[1]);
    return true;
  }
  return false;
}

const BLOCKED_SUFFIX = /\.(local|localhost|internal|lan|home|corp|intranet|test|example|invalid)$/i;

export class NotPublicHostError extends Error {
  constructor(readonly host: string) {
    super("Host is not a public website");
    this.name = "NotPublicHostError";
  }
}

/** Throws NotPublicHostError unless the host has a dot, is not an internal name and resolves only to public addresses. */
export async function assertPublicHost(host: string): Promise<void> {
  const h = host.toLowerCase();
  if (!h.includes(".") || BLOCKED_SUFFIX.test(h) || isIP(h) !== 0) throw new NotPublicHostError(host);
  let addrs: { address: string }[];
  try {
    addrs = await lookup(h, { all: true });
  } catch {
    throw new NotPublicHostError(host);
  }
  if (addrs.length === 0 || addrs.some((a) => !isPublicIp(a.address))) throw new NotPublicHostError(host);
}
