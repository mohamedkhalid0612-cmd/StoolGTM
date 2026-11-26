/** ICP versioning (FR-ICP-3): every save is a NEW version, never an update. */
import { isIcpComplete, type IcpAnalysis, type IcpDraftInput, type IcpEvidence, type IcpProfile, type IcpSource, type IcpVersion } from "@/lib/contracts";

export function nextIcpVersion(existing: readonly number[]): number {
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

export interface IcpRow {
  id: string;
  version: number;
  /** A draft row may miss industries or countries (CR-007, `complete = false`). */
  criteria: IcpDraftInput;
  source: IcpSource;
  evidence: IcpEvidence[];
  /** CR-007: null/absent on older rows (they have no profile and are complete). */
  profile?: IcpProfile | null;
  analysis?: IcpAnalysis | null;
  complete?: boolean;
  created_by: string | null;
  created_at: string;
}

/**
 * Newest first. `current` is the latest COMPLETE version (research uses only this, FR-ICP-4); `draft` is a newer incomplete version, or null.
 * Research stays disabled until a complete version exists.
 */
export function toIcpState(rows: readonly IcpRow[]): { current: IcpVersion | null; draft: IcpVersion | null; versions: IcpVersion[] } {
  const versions = [...rows].sort((a, b) => b.version - a.version).map(toVersion);
  const current = versions.find((v) => isIcpComplete(v)) ?? null;
  const newest = versions[0] ?? null;
  const draft = newest && !isIcpComplete(newest) && (!current || newest.version > current.version) ? newest : null;
  return { current, draft, versions };
}

export function toVersion(r: IcpRow): IcpVersion {
  return {
    id: r.id,
    version: r.version,
    criteria: r.criteria,
    source: r.source,
    evidence: r.evidence,
    complete: r.complete ?? true,
    ...(r.profile ? { profile: r.profile } : {}),
    ...(r.analysis ? { analysis: r.analysis } : {}),
    created_by: r.created_by,
    created_at: new Date(r.created_at).toISOString(),
  };
}
