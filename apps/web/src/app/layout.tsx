import type { Metadata } from "next";
import { Instrument_Serif, JetBrains_Mono, Urbanist } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { NativeAppFlag } from "../components/NativeAppFlag";
import { siteUrl } from "../lib/siteUrl";

// The same pairing as the homepage: Urbanist for text, Instrument Serif italic for what Cece says.
const urbanist = Urbanist({
  subsets: ["latin"],
  style: ["normal", "italic"],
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
  // Public pages opt in individually. Private pages never inherit a homepage canonical or preview.
  title: "CeCortex",
  robots: { index: false, follow: false },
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
