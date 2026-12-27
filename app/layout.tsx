import type { Metadata, Viewport } from "next";
import { Anek_Devanagari, Bricolage_Grotesque, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const sans = Bricolage_Grotesque({ subsets: ["latin"], variable: "--sans" });
const hindi = Anek_Devanagari({ subsets: ["devanagari"], variable: "--hindi" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--mono" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food from any AI assistant. Your allergies, diet and budget are enforced by the server.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${sans.variable} ${hindi.variable} ${mono.variable}`}><body>{children}</body></html>;
}
