import type { Metadata } from "next";
import { Inter, Kantumruy_Pro } from "next/font/google";
import { getLocale } from "@/lib/server/i18n";
import "./globals.css";

const khmer = Kantumruy_Pro({ subsets: ["khmer", "latin"], weight: ["400", "600", "700"], variable: "--font-khmer" });
const latin = Inter({ subsets: ["latin"], variable: "--font-latin" });

export const metadata: Metadata = {
  title: "Davin",
  description: "ស្ទូឌីយោវីដេអូ AI ខ្មែរ — Khmer-first AI video studio",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${khmer.variable} ${latin.variable}`}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
