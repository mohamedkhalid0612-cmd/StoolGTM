import type { SupabaseClient } from "@supabase/supabase-js";
import { OutreachQualification } from "@/lib/contracts/outreach-qualification";

export type StoredQualification = { profile_url: string; result: OutreachQualification };

export interface OutreachQualificationStore {
  getOutreachQualification(orgId: string, contactId: string, icpVersion: number): Promise<StoredQualification | null>;
  listOutreachQualifications(orgId: string, icpVersion: number): Promise<OutreachQualification[]>;
  saveOutreachQualification(orgId: string, icpVersion: number, row: StoredQualification): Promise<void>;
}

export function createOutreachQualificationMethods(db: () => SupabaseClient): OutreachQualificationStore {
  return {
    async getOutreachQualification(orgId, contactId, icpVersion) {
      const { data, error } = await db().from("outreach_qualifications").select("profile_url,result")
        .eq("org_id", orgId).eq("contact_id", contactId).eq("icp_version", icpVersion).maybeSingle();
      if (error) throw new Error("Could not read the outreach qualification.");
      return data ? { profile_url: data.profile_url, result: OutreachQualification.parse(data.result) } : null;
    },
    async listOutreachQualifications(orgId, icpVersion) {
      const { data, error } = await db().from("outreach_qualifications").select("result")
        .eq("org_id", orgId).eq("icp_version", icpVersion).order("checked_at", { ascending: false }).limit(100);
      if (error) throw new Error("Could not read outreach qualifications.");
      return data.map((row) => OutreachQualification.parse(row.result));
    },
    async saveOutreachQualification(orgId, icpVersion, row) {
      const r = row.result;
      const { error } = await db().from("outreach_qualifications").upsert({
        org_id: orgId, icp_version: icpVersion, contact_id: r.contact_id, company_id: r.company_id,
        profile_url: row.profile_url, checked_at: r.checked_at, expires_at: r.expires_at, result: r,
      }, { onConflict: "org_id,contact_id,icp_version" });
      if (error) throw new Error("Could not save the outreach qualification.");
    },
  };
}
