import type { Metadata } from "next";

// Milestone 0 placeholder. The design system, fonts and app shell arrive in
// Milestone 1 after the UI gate (decisions D-06, D-07, D-11). Owner from M1: WS-FE.
export const metadata: Metadata = {
  title: "StoolGTM",
  description: "Research-first B2B prospecting assistant (MVP in development).",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
