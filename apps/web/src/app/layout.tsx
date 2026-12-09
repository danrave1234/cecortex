import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, Urbanist } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { NativeAppFlag } from "../components/NativeAppFlag";
import { siteUrl } from "../lib/siteUrl";

// The same pairing as the homepage: Urbanist for text, Instrument Serif italic for what Cece says.
const urbanist = Urbanist({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-serif",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  openGraph: {
    title: "Cece, your business voice assistant",
    description: "A voice assistant that learns your business and answers from what you tell her.",
    siteName: "CeCortex",
    type: "website",
  },
  title: "Cece, your business voice assistant | CeCortex",
  description:
    "Cece is a personal AI assistant for any business. She learns what yours does, keeps working in the cloud, and brings important things to your attention.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-surface="evening"
      data-scroll-behavior="smooth"
      className={`${urbanist.variable} ${instrumentSerif.variable} ${jetbrainsMono.variable}`}
      // The Android and iOS apps set safe-area CSS variables on <html> before React loads.
      suppressHydrationWarning
    >
      <body>
        <NativeAppFlag />
        {children}
      </body>
    </html>
  );
}
