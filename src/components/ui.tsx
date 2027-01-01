import React from "react";

export function Card({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-slate-800 bg-slate-900/60 ${className}`}>
      <header className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "pos" | "neg" | "warn" | "muted" }) {
  const c = tone === "pos" ? "text-emerald-400" : tone === "neg" ? "text-rose-400" : tone === "warn" ? "text-amber-400" : tone === "muted" ? "text-slate-500" : "text-slate-100";
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`truncate font-mono text-sm ${c}`}>{value}</div>
      {sub != null && <div className="truncate text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "green" | "red" | "amber" | "slate" | "blue" | "violet" }) {
  const m: Record<string, string> = {
    green: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30", red: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    amber: "bg-amber-500/15 text-amber-300 border-amber-500/30", slate: "bg-slate-500/15 text-slate-300 border-slate-500/30",
    blue: "bg-sky-500/15 text-sky-300 border-sky-500/30", violet: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  };
  return <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${m[tone]}`}>{children}</span>;
}

export const fmtPrice = (p: number | null | undefined) => {
  if (p == null || !Number.isFinite(p)) return "—";
  const a = Math.abs(p);
  const d = a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 4 : 6;
  return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const fmtUsd = (v: number | null | undefined) => {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  return (v < 0 ? "-" : "") + "$" + (a >= 1e9 ? (a / 1e9).toFixed(2) + "B" : a >= 1e6 ? (a / 1e6).toFixed(2) + "M" : a >= 1e3 ? (a / 1e3).toFixed(1) + "K" : a.toFixed(2));
};
export const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
export const num = (v: number | null | undefined, d = 3) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));

export function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  return <div className="h-1.5 w-full overflow-hidden rounded bg-slate-800"><div className={`h-full ${color}`} style={{ width: `${Math.min(100, (Math.abs(value) / (max || 1)) * 100)}%` }} /></div>;
}
