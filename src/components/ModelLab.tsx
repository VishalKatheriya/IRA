"use client";
import { useState } from "react";
import type { Profile } from "@/lib/types";
import { Badge, Card, Stat, num, pct } from "./ui";

function Spark({ data, h = 50 }: { data: number[]; h?: number }) {
  if (data.length < 2) return <div className="text-[11px] text-slate-500">No trades exceeded the cost threshold in the test window.</div>;
  const min = Math.min(0, ...data), max = Math.max(0, ...data), w = 300;
  const y = (v: number) => h - ((v - min) / (max - min || 1)) * h;
  const d = data.map((v, i) => `${(i / (data.length - 1)) * w},${y(v)}`).join(" ");
  return <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full"><line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke="#334155" strokeDasharray="3" /><polyline points={d} fill="none" stroke={data[data.length - 1] >= 0 ? "#10b981" : "#f43f5e"} strokeWidth={1.5} /></svg>;
}

function Reliability({ rows }: { rows: { predicted: number; observed: number; n: number }[] }) {
  const s = 120;
  return (
    <svg viewBox={`0 0 ${s} ${s}`} className="h-32 w-32 rounded bg-slate-950">
      <line x1={0} y1={s} x2={s} y2={0} stroke="#334155" strokeDasharray="3" />
      {rows.map((r, i) => <circle key={i} cx={r.predicted * s} cy={s - r.observed * s} r={Math.min(6, 2 + Math.log10(r.n + 1))} fill="#38bdf8" />)}
    </svg>
  );
}

export default function ModelLab({ profile }: { profile: Profile }) {
  const [hi, setHi] = useState(0);
  const H = profile.horizons[hi];
  if (!H) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {profile.horizons.map((h, i) => (
          <button key={h.horizon} onClick={() => setHi(i)} className={`rounded px-2.5 py-1 text-xs ${i === hi ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}>
            {h.horizon}m {h.deployable ? "✓" : ""}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">Model v{profile.version} · trained {new Date(profile.trainedAt).toLocaleString()} · split dev/cal/test {H.split.dev}/{H.split.cal}/{H.split.test}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Badge tone={H.statisticalEdge ? "green" : "slate"}>Statistical edge: {H.statisticalEdge ? "yes" : "no"}</Badge>
        <Badge tone={H.economicEdge ? "green" : "amber"}>Net-of-cost edge: {H.economicEdge ? "yes" : "no"}</Badge>
        <Badge tone={H.calibrated ? "green" : "amber"}>Calibrated: {H.calibrated ? "yes" : "no"}</Badge>
        <Badge tone={H.deployable ? "green" : "red"}>{H.deployable ? "Deployable (paper)" : "NO TRADE — no validated net edge"}</Badge>
        <Badge tone="violet">Deployed: {H.deployed}</Badge>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead className="text-slate-500"><tr className="border-b border-slate-800 text-left">
            <th className="py-1 pr-2">Model</th><th className="pr-2">Family</th><th className="pr-2">Optimiser</th><th className="pr-2 text-right">CV RMSE</th><th className="pr-2 text-right">OOS RMSE</th><th className="pr-2 text-right">OOS MAE</th><th className="pr-2 text-right">Skill vs RW</th><th className="pr-2 text-right">Dir acc</th><th className="pr-2 text-right">p</th><th>Verdict</th>
          </tr></thead>
          <tbody>
            {H.leaderboard.map((r) => (
              <tr key={r.name} className="border-b border-slate-900 font-mono">
                <td className="py-1 pr-2 font-sans text-slate-200">{r.name}</td>
                <td className="pr-2 text-slate-400">{r.family}</td>
                <td className="pr-2 font-sans text-slate-400">{r.optimizer}{r.trials > 1 ? ` (${r.trials})` : ""}</td>
                <td className="pr-2 text-right">{(r.cvRmse * 1e4).toFixed(2)}bp</td>
                <td className="pr-2 text-right">{(r.testRmse * 1e4).toFixed(2)}bp</td>
                <td className="pr-2 text-right">{(r.testMae * 1e4).toFixed(2)}bp</td>
                <td className={`pr-2 text-right ${r.skillVsZero > 0 ? "text-emerald-400" : "text-rose-400"}`}>{pct(r.skillVsZero * 100, 3)}</td>
                <td className="pr-2 text-right">{(r.testDirAcc * 100).toFixed(1)}%</td>
                <td className="pr-2 text-right">{r.dirPValue.toFixed(3)}</td>
                <td className={`font-sans ${r.accepted ? "text-emerald-400" : r.family === "baseline" ? "text-slate-500" : "text-rose-400"}`}>{r.reason}</td>
              </tr>
            ))}
            <tr className="font-mono text-sky-300"><td className="py-1 font-sans">Ensemble (NNLS on calibration window)</td><td>ensemble</td><td className="font-sans">NNLS weight opt.</td><td /><td className="text-right">{(H.ensemble.testRmse * 1e4).toFixed(2)}bp</td><td /><td className="text-right">{pct(H.ensemble.skillVsZero * 100, 3)}</td><td className="text-right">{(H.ensemble.testDirAcc * 100).toFixed(1)}%</td><td className="text-right">{H.ensemble.dirPValue.toFixed(3)}</td><td className="font-sans text-[10px]">{H.ensemble.weights.map((w) => `${w.name}: ${(w.w * 100).toFixed(0)}%`).join(" · ") || "no accepted members"}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Card title="Probability calibration (OOS)">
          <div className="flex gap-3">
            <Reliability rows={H.calibration.reliability} />
            <div className="space-y-2">
              <Stat label="Brier" value={num(H.calibration.brier, 4)} sub={`base-rate ${num(H.calibration.brierBaseline, 4)}`} tone={H.calibration.brier <= H.calibration.brierBaseline ? "pos" : "neg"} />
              <Stat label="ECE" value={num(H.calibration.ece, 4)} />
              <Stat label="Method" value="Isotonic (PAV)" />
            </div>
          </div>
        </Card>
        <Card title="Quantile forecast (Q10–Q90, split-conformal)">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Nominal" value={`${(H.quantiles.nominal * 100).toFixed(0)}%`} />
            <Stat label="OOS coverage" value={`${(H.quantiles.coverage * 100).toFixed(1)}%`} tone={Math.abs(H.quantiles.coverage - 0.8) < 0.05 ? "pos" : "warn"} />
            <Stat label="Pinball Q10" value={(H.quantiles.pinball10 * 1e4).toFixed(3) + "bp"} />
            <Stat label="Pinball Q90" value={(H.quantiles.pinball90 * 1e4).toFixed(3) + "bp"} />
          </div>
        </Card>
        <Card title="Cost-aware backtest (OOS, non-overlapping)">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Trades" value={H.backtest.trades} />
            <Stat label="Net return" value={pct(H.backtest.netReturnPct)} tone={H.backtest.netReturnPct > 0 ? "pos" : "neg"} />
            <Stat label="Max DD" value={pct(-H.backtest.maxDrawdownPct)} />
            <Stat label="Win rate" value={`${(H.backtest.winRate * 100).toFixed(1)}%`} />
            <Stat label="Cost / trade" value={`${H.backtest.costRetPct.toFixed(3)}%`} />
            <Stat label="Threshold" value={`${H.backtest.threshold}× cost`} sub="adaptive (cal window)" />
          </div>
          <Spark data={H.backtest.equity} />
          <div className="text-[10px] text-slate-500">Gross (every bar, no costs): {pct(H.backtest.grossReturnPct)}</div>
        </Card>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Card title="Permutation importance (OOS)">
          {H.importance.map((f) => (
            <div key={f.name} className="mb-1 flex items-center gap-2 text-[11px]"><span className="w-28 truncate text-slate-400">{f.name}</span><div className="h-1.5 flex-1 rounded bg-slate-800"><div className="h-full rounded bg-violet-500" style={{ width: `${Math.max(0, Math.min(100, f.importance * 2000))}%` }} /></div><span className="w-14 text-right font-mono text-slate-500">{(f.importance * 100).toFixed(3)}%</span></div>
          ))}
        </Card>
        <Card title="OLS significance & residual diagnostics (5m)">
          <div className="max-h-40 overflow-auto text-[11px]">
            {profile.diagnostics.coefs.map((c) => <div key={c.name} className="flex justify-between font-mono"><span className="font-sans text-slate-400">{c.name}</span><span className={c.pValue < 0.05 ? "text-emerald-400" : "text-slate-500"}>t={c.t} p={c.pValue}</span></div>)}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Stat label="Breusch–Pagan LM" value={profile.diagnostics.residual.breuschPaganLM} sub={profile.diagnostics.residual.heteroscedastic ? "heteroscedastic" : "homoscedastic"} tone={profile.diagnostics.residual.heteroscedastic ? "warn" : "pos"} />
            <Stat label="Resid lag-1 ρ" value={profile.diagnostics.residual.lag1Autocorr} />
            <Stat label="Excess kurtosis" value={profile.diagnostics.residual.excessKurtosis} tone="warn" />
          </div>
        </Card>
        <Card title="Feature selection">
          <div className="text-[11px] text-slate-400">Selected ({profile.features.selected.length}/{profile.features.total}): <span className="text-slate-200">{profile.features.selected.join(", ")}</span></div>
          <div className="mt-2 text-[11px] text-slate-500">Collinear drops (|ρ|&gt;0.92): {profile.features.multicollinearDropped.map((d) => `${d.name}~${d.with} (${d.r})`).join(", ") || "none"}</div>
          <div className="mt-2 text-[11px] text-slate-500">RFE path: {profile.features.rfePath.map((p) => `${p.k}→${(p.cv * 1e4).toFixed(3)}bp`).join(" · ")}</div>
        </Card>
      </div>
    </div>
  );
}
