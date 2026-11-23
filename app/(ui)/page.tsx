import { redirect } from "next/navigation";

// The public marketing landing page is milestone M1b and will replace this redirect.
export default function Home() {
  redirect("/dashboard");
}
