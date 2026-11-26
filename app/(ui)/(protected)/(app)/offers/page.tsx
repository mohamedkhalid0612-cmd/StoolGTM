import type { Metadata } from "next";
import { OffersView } from "@/components/offers/OffersView";

export const metadata: Metadata = { title: "Offers" };

export default function OffersPage() {
  return <OffersView />;
}
