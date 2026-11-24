import type { Metadata } from "next";
import { ImportDetailView } from "@/components/imports/ImportDetailView";

export const metadata: Metadata = { title: "Import result" };

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ImportDetailView id={id} />;
}
