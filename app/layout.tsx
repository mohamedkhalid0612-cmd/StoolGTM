import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";

// Inter with its optical-size axis: text from 32 px uses the display cut automatically (CR-012 design system, G2).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", axes: ["opsz"] });

export const metadata: Metadata = {
  title: { default: "StoolGTM", template: "%s · StoolGTM" },
  description: "Research-first B2B prospecting: cited research, ICP scoring and human-approved messages.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={inter.variable}>
      <head><script async src="http://localhost:3000/sdk/v1.js" data-site="EYxgXNcF2e9UmH8s4f8yqNMdOm8ZMIgssj4GMX6aOXY"></script></head>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
