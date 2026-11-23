import type { Metadata } from "next";
import { IcpView } from "@/components/icp/IcpView";

export const metadata: Metadata = { title: "ICP" };

export default function IcpPage() {
  return <IcpView />;
}
