import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "IRA · Adaptive Quant Intelligence for TradingView",
  description: "Read-only, research-grade quantitative market intelligence engine with a TradingView-safe Chrome extension.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-[#070d19] text-slate-200 antialiased">{children}</body>
    </html>
  );
}
