import type { Metadata } from "next";
import { CampaignDetailView } from "@/components/campaigns/CampaignDetailView";

export const metadata: Metadata = { title: "Campaign" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `key` makes a new campaign open with fresh state (no notice or open rename box carried over from the last one).
  return <CampaignDetailView key={id} id={id} />;
}
