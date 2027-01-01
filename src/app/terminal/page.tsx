import { Suspense } from "react";
import Terminal from "@/components/Terminal";

export const metadata = { title: "IRA Terminal · Quant Intelligence" };

export default function TerminalPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#070d19] p-8 text-slate-400">Loading terminal…</div>}>
      <Terminal />
    </Suspense>
  );
}
