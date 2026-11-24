/** ICP versioning (FR-ICP-3): every save is a NEW version, never an update. */
import type { IcpEvidence, IcpInput, IcpSource, IcpVersion } from "@/lib/contracts";

export function nextIcpVersion(existing: readonly number[]): number {
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

export interface IcpRow {
  id: string;
  version: number;
  criteria: IcpInput;
  source: IcpSource;
  evidence: IcpEvidence[];
  created_by: string | null;
  created_at: string;
}

/** Newest first; `current` is the highest version or null (research stays disabled until an ICP exists, FR-ICP-4). */
export function toIcpState(rows: readonly IcpRow[]): { current: IcpVersion | null; versions: IcpVersion[] } {
  const versions = [...rows].sort((a, b) => b.version - a.version).map(toVersion);
  return { current: versions[0] ?? null, versions };
}

export function toVersion(r: IcpRow): IcpVersion {
  return { id: r.id, version: r.version, criteria: r.criteria, source: r.source, evidence: r.evidence, created_by: r.created_by, created_at: new Date(r.created_at).toISOString() };
}
