"use client";
import { useEffect, useRef, useState } from "react";
import type { Job } from "@/lib/types";
import { Badge } from "./ui";

const STAGES = [
  { at: 2, label: "Historical data collection (30d · 1m OHLCV)" },
  { at: 22, label: "Funding / OI / microstructure availability" },
  { at: 28, label: "Data validation (timestamps, duplicates, gaps)" },
  { at: 32, label: "Historical statistics" },
  { at: 38, label: "Regime models (GARCH, HMM)" },
  { at: 45, label: "Feature generation" },
  { at: 52, label: "Feature selection (collinearity, RFE)" },
  { at: 55, label: "Model training & hyperparameter optimisation" },
  { at: 95, label: "Walk-forward validation & calibration" },
  { at: 100, label: "Model readiness / live activation" },
];

export default function SystemLoading({ symbol, onReady }: { symbol: string; onReady: () => void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    (async () => {
      const r = await fetch("/api/load", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol }) });
      const j = await r.json();
      if (!r.ok) { setErr(j.error); return; }
      timer = setInterval(async () => {
        const s = await fetch(`/api/load?id=${j.jobId}`).then((x) => x.json()).catch(() => null);
        if (!s?.job) return;
        setJob(s.job);
        if (s.job.status === "ready") { if (timer) clearInterval(timer); setTimeout(onReady, 900); }
        if (s.job.status === "failed") { if (timer) clearInterval(timer); setErr(s.job.error); }
      }, 1000);
    })();
    return () => { if (timer) clearInterval(timer); };
  }, [symbol, onReady]);

  useEffect(() => { logRef.current?.scrollTo({ top: 1e9 }); }, [job?.log?.length]);

  const p = job?.progress ?? 0;
  const st = (job?.stats ?? {}) as { candlesFetched?: number; sources?: Record<string, string>; dataQuality?: Record<string, number>; dataQualityPass?: boolean; features?: { selected: string[] } };
  return (
    <div className="mx-auto max-w-5xl p-4">
      <div className="rounded-xl border border-sky-900/60 bg-gradient-to-b from-slate-900 to-slate-950 p-5 shadow-2xl shadow-sky-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-[0.3em] text-sky-400">IRA · System Loading</div>
            <h2 className="font-mono text-2xl text-slate-100">{job?.symbol ?? symbol}</h2>
          </div>
          <Badge tone={err ? "red" : job?.status === "ready" ? "green" : "blue"}>{err ? "FAILED" : job?.status === "ready" ? "READY" : "INITIALISING"}</Badge>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded bg-slate-800"><div className="h-full bg-gradient-to-r from-sky-500 to-violet-500 transition-all" style={{ width: `${p}%` }} /></div>
        <div className="mt-1 flex justify-between text-xs text-slate-400"><span>{job?.stage ?? "Resolving symbol…"}</span><span className="font-mono">{p.toFixed(0)}%</span></div>
        {err && <div className="mt-3 rounded border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-300">{err}</div>}

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            {STAGES.map((s, i) => {
              const done = p >= (STAGES[i + 1]?.at ?? 100) || job?.status === "ready";
              const active = !done && p >= s.at;
              return (
                <div key={s.label} className="flex items-center gap-2 text-xs">
                  <span className={`h-2 w-2 rounded-full ${done ? "bg-emerald-400" : active ? "animate-pulse bg-sky-400" : "bg-slate-700"}`} />
                  <span className={done ? "text-slate-300" : active ? "text-sky-300" : "text-slate-600"}>{s.label}</span>
                </div>
              );
            })}
          </div>
          <div className="space-y-2 text-xs">
            <Row k="Candles processed" v={st.candlesFetched?.toLocaleString() ?? "—"} />
            <Row k="Trades processed (historical)" v="0 — not offered by public API" warn />
            <Row k="Order-book history coverage" v="0% — live snapshots accumulating" warn />
            {st.sources && Object.entries(st.sources).map(([k, v]) => <Row key={k} k={`Source · ${k}`} v={v} warn={/unavail|FAIL/i.test(v)} />)}
            {st.dataQuality && <Row k="Data quality" v={`${st.dataQualityPass ? "PASS" : "DEGRADED"} · gaps ${st.dataQuality.missingPct}% · ${st.dataQuality.coverageDays}d`} warn={!st.dataQualityPass} />}
            {st.features && <Row k="Selected features" v={st.features.selected.join(", ")} />}
          </div>
        </div>
        <div ref={logRef} className="mt-4 h-56 overflow-auto rounded border border-slate-800 bg-black/50 p-2 font-mono text-[11px] leading-relaxed text-slate-400">
          {(job?.log ?? []).map((l, i) => <div key={i} className={/DEPLOYABLE/.test(l) ? "text-emerald-400" : /NO TRADE|failed|DEGRADED/i.test(l) ? "text-amber-400" : ""}>{l}</div>)}
        </div>
        <p className="mt-3 text-[11px] text-slate-500">Historical L2 depth and individual trades cannot be reconstructed from candles and are never fabricated. Liquidity models run only on live order-book snapshots.</p>
      </div>
    </div>
  );
}

function Row({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return <div className="flex justify-between gap-3 border-b border-slate-800/60 pb-1"><span className="text-slate-500">{k}</span><span className={`text-right ${warn ? "text-amber-400" : "text-slate-300"}`}>{v}</span></div>;
}
