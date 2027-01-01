"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import type { Analysis, Forecast, Profile, RiskResult } from "@/lib/types";
import { Badge, Bar, Card, Stat, fmtPrice, fmtUsd, num, pct } from "./ui";
import SystemLoading from "./SystemLoading";
import ModelLab from "./ModelLab";
import SimpleSignal from "./SimpleSignal";

const QuantChart = dynamic(() => import("./QuantChart"), { ssr: false, loading: () => <div className="h-[460px] animate-pulse bg-slate-900" /> });

interface PaperRow { id: number; symbol: string; side: string; entry: number; stop: number; target1: number; target2: number; qty: number; fees: number; status: string; exitPrice: number | null; pnl: number | null; mark: number | null; unrealized: number | null; createdAt: string }

export default function Terminal() {
  const sp = useSearchParams();
  const router = useRouter();
  const symbolParam = (sp.get("symbol") || sp.get("tv") || "BTCUSD").toUpperCase();
  const embed = sp.get("embed") === "1";
  const [phase, setPhase] = useState<"check" | "loading" | "live">("check");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [data, setData] = useState<Analysis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState("models");
  const [input, setInput] = useState(symbolParam);
  const [risk, setRisk] = useState<RiskResult | null>(null);
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [autoRisk, setAutoRisk] = useState<RiskResult | null>(null);
  const [paperMsg, setPaperMsg] = useState<string | null>(null);
  const lastAuto = useRef(0);
  const [layers, setLayers] = useState<Record<string, boolean>>({ liquidity: true, pools: true, poc: true, forecast: true, large: true, delta: true, cvd: true });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { setInput(symbolParam); setPhase("check"); setData(null); setProfile(null); setRisk(null); }, [symbolParam]);

  const loadProfile = useCallback(async () => {
    const r = await fetch(`/api/profile?symbol=${encodeURIComponent(symbolParam)}`).then((x) => x.json()).catch(() => null);
    if (!r || r.error) { setErr(r?.error ?? "Backend unreachable"); return; }
    setProfile(r.profile);
    setPhase(r.modelLoaded ? "live" : "loading");
  }, [symbolParam]);

  useEffect(() => { if (phase === "check") loadProfile(); }, [phase, loadProfile]);

  useEffect(() => {
    if (phase !== "live") return;
    let alive = true;
    const pull = async () => {
      const r = await fetch(`/api/analysis?symbol=${encodeURIComponent(symbolParam)}`).then((x) => x.json()).catch((e) => ({ error: String(e) }));
      if (!alive) return;
      if (r.error) setErr(r.error); else { setErr(null); setData(r); if (!r.modelLoaded) setPhase("loading"); }
    };
    pull();
    const t = setInterval(pull, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [phase, symbolParam, reloadKey]);

  const onReady = useCallback(() => { setPhase("check"); }, []);
  const forecasts = (data?.forecasts ?? []) as Forecast[];
  const chartRisk = risk ?? autoRisk;

  const recordPaper = useCallback(async () => {
    if (!chartRisk) return;
    const r = await fetch("/api/paper", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: data?.symbol ?? symbolParam, side: chartRisk.side, entry: chartRisk.entry, stop: chartRisk.stop, target1: chartRisk.target1, target2: chartRisk.target2, qty: chartRisk.qty, fees: chartRisk.feesUsd }) }).then((x) => x.json());
    setPaperMsg(r.error ?? `Paper trade #${r.trade.id} recorded ✓`);
  }, [chartRisk, data?.symbol, symbolParam]);

  // Auto-compute entry / SL / TP from the best forecast so levels are always on the chart.
  useEffect(() => {
    if (!data || !forecasts.length) return;
    const now = Date.now();
    if (now - lastAuto.current < 15000) return;
    lastAuto.current = now;
    const f = forecasts.find((x) => x.tradeable) ?? forecasts.find((x) => x.horizonMin === 5) ?? forecasts[0];
    if (!f) return;
    fetch("/api/risk", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ symbol: data.symbol, side: f.probUp >= 0.5 ? "long" : "short", equity: 1000, riskPct: 1, maxCapitalPct: 25, leverage: 10, holdHours: f.horizonMin / 60, inRange: data.inRange, forecast: { probUp: f.probUp, expectedRetPct: f.expectedRetPct, lowerPct: f.lowerPct, upperPct: f.upperPct, deployable: f.deployable, expectedVolPct: f.expectedVolPct } }),
    }).then((r) => r.json()).then((j) => { if (!j.error) setAutoRisk(j); }).catch(() => {});
  }, [data, forecasts]);
  const go = (s: string) => router.push(`/terminal?symbol=${encodeURIComponent(s.trim().toUpperCase())}${embed ? "&embed=1" : ""}`);

  if (phase === "loading") return <Shell embed={embed} input={input} setInput={setInput} go={go}><SystemLoading key={symbolParam + reloadKey} symbol={symbolParam} onReady={onReady} /></Shell>;
  if (!data) return <Shell embed={embed} input={input} setInput={setInput} go={go}><div className="p-8 text-center text-sm text-slate-400">{err ? <span className="text-rose-400">{err}</span> : "Connecting to quant engine…"}</div></Shell>;

  const st = data.status;
  return (
    <Shell embed={embed} input={input} setInput={setInput} go={go}>
      {/* Status strip */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-3 py-2 text-[11px]">
        <span className="font-mono text-lg text-slate-100">{data.symbol}</span>
        <span className="font-mono text-lg text-slate-300">{fmtPrice(data.price)}</span>
        {data.tvSymbol !== data.symbol && <Badge tone="blue">TV {data.tvSymbol}</Badge>}
        <Badge tone={st.stale ? "red" : "green"}>{st.stale ? "STALE DATA — analysis paused" : "LIVE"}</Badge>
        {(["candles", "ticker", "orderBook", "trades"] as const).map((k) => <Badge key={k} tone={st[k] === "connected" ? "green" : "red"}>{k}</Badge>)}
        <Badge tone={st.latencyMs < 800 ? "slate" : "amber"}>latency {st.latencyMs}ms</Badge>
        <Badge tone={data.dataQualityPass ? "green" : "amber"}>DQ {data.dataQualityPass ? "pass" : "degraded"}</Badge>
        <Badge tone="violet">model v{data.profileVersion}</Badge>
        {data.drift && <Badge tone={data.drift.driftDetected ? "amber" : "green"}>drift {data.drift.driftDetected ? "DETECTED" : "stable"} (PSI {num(data.drift.maxPsi, 2)})</Badge>}
        {!data.inRange && <Badge tone="red">outside validated range</Badge>}
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setMode("simple")} className={`rounded px-2 py-1 ${mode === "simple" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400"}`}>Simple</button>
          <button onClick={() => setMode("advanced")} className={`rounded px-2 py-1 ${mode === "advanced" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400"}`}>Advanced</button>
          <button onClick={() => { setReloadKey((k) => k + 1); setPhase("loading"); }} className="rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700">↻ Retrain</button>
        </div>
      </div>
      {err && <div className="bg-rose-950/50 px-3 py-1 text-[11px] text-rose-300">Last refresh failed: {err} — showing last good data, not continuing silently.</div>}

      {mode === "simple" ? (
        <div className="space-y-3 p-3">
          <SimpleSignal data={data} forecasts={forecasts} risk={chartRisk} onPaper={recordPaper} paperMsg={paperMsg} />
          <Card title="Chart — ENTRY / STOP / TP1 / TP2 lines" right={<span className="text-[10px] text-slate-500">1m candles · levels update automatically</span>}>
            <QuantChart data={data} forecasts={st.stale ? [] : forecasts} risk={chartRisk} layers={layers} height={embed ? 340 : 480} />
          </Card>
          <ForecastPanel forecasts={forecasts} stale={st.stale} f30={data.forecast30s} />
        </div>
      ) : (
      <div className={`grid gap-3 p-3 ${embed ? "" : "lg:grid-cols-12"}`}>
        <div className={`space-y-3 ${embed ? "" : "lg:col-span-8"}`}>
          <Card title="Quant chart · 1m" right={
            <div className="flex flex-wrap gap-1">
              {Object.keys(layers).map((k) => <button key={k} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))} className={`rounded px-1.5 py-0.5 text-[10px] ${layers[k] ? "bg-sky-700 text-white" : "bg-slate-800 text-slate-500"}`}>{k}</button>)}
            </div>}>
            <div className={embed ? "" : "grid grid-cols-[1fr_150px] gap-2"}>
              <QuantChart data={data} forecasts={st.stale ? [] : forecasts} risk={chartRisk} layers={layers} height={embed ? 340 : 480} />
              {!embed && <DepthHeat data={data} />}
            </div>
          </Card>
          <ForecastPanel forecasts={forecasts} stale={st.stale} f30={data.forecast30s} />
        </div>
        <div className={`space-y-3 ${embed ? "" : "lg:col-span-4"}`}>
          <RegimePanel data={data} />
          <RiskPanel data={data} forecasts={forecasts} onResult={setRisk} />
          <LiquidityPanel data={data} />
          <FlowPanel data={data} />
        </div>
      </div>
      )}

      {mode === "advanced" && (
      <div className="px-3 pb-6">
        <div className="mb-2 flex flex-wrap gap-1 border-b border-slate-800">
          {[["models", "Model Lab"], ["profile", "Instrument profile"], ["paper", "Paper trading"], ["monitor", "Monitoring & drift"], ["tv", "TradingView alerts"]].map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-3 py-1.5 text-xs ${tab === k ? "border-b-2 border-sky-500 text-sky-300" : "text-slate-400 hover:text-slate-200"}`}>{l}</button>
          ))}
        </div>
        {tab === "models" && profile && <ModelLab profile={profile} />}
        {tab === "profile" && profile && <ProfilePanel p={profile} />}
        {tab === "paper" && <PaperPanel symbol={data.symbol} risk={risk} />}
        {tab === "monitor" && <MonitorPanel data={data} />}
        {tab === "tv" && <TvPanel />}
      </div>)}
    </Shell>
  );
}

function Shell({ children, embed, input, setInput, go }: { children: React.ReactNode; embed: boolean; input: string; setInput: (s: string) => void; go: (s: string) => void }) {
  return (
    <div className="min-h-screen bg-[#070d19] text-slate-200">
      <nav className="flex items-center gap-3 border-b border-slate-800 bg-slate-950 px-3 py-2">
        <a href="/" className="font-semibold tracking-wide text-sky-400">IRA<span className="text-slate-500"> · Quant Intelligence</span></a>
        <form onSubmit={(e) => { e.preventDefault(); go(input); }} className="ml-auto flex gap-1">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="BINANCE:ETHUSDT.P or ETHUSD" className="w-44 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs outline-none focus:border-sky-500 sm:w-60" />
          <button className="rounded bg-sky-600 px-2 py-1 text-xs text-white hover:bg-sky-500">Analyse</button>
        </form>
        <a href="/bot" target={embed ? "_blank" : undefined} className="rounded bg-emerald-700 px-2 py-1 text-xs text-white">Auto Bot</a>
        {!embed && <span className="hidden text-[10px] text-slate-500 md:block">Read-only · paper trading only</span>}
      </nav>
      {children}
    </div>
  );
}

function DepthHeat({ data }: { data: Analysis }) {
  const l = data.liquidity;
  if (!l) return <div className="text-[10px] text-amber-400">Order book unavailable — liquidity model disabled.</div>;
  const asks = l.ladder.asks.slice(0, 25).reverse(), bids = l.ladder.bids.slice(0, 25);
  const max = Math.max(...asks.map((a) => a.notional), ...bids.map((b) => b.notional), 1);
  const row = (x: { price: number; notional: number }, side: "a" | "b") => (
    <div key={side + x.price} className="relative flex h-[8.5px] items-center justify-between font-mono text-[8px] leading-none">
      <div className={`absolute right-0 top-0 h-full ${side === "a" ? "bg-rose-500" : "bg-emerald-500"}`} style={{ width: `${(x.notional / max) * 100}%`, opacity: 0.25 + 0.75 * (x.notional / max) }} />
      <span className="relative z-10 text-slate-300">{fmtPrice(x.price)}</span><span className="relative z-10 text-slate-400">{fmtUsd(x.notional)}</span>
    </div>
  );
  return (
    <div className="flex flex-col justify-center gap-[1px] overflow-hidden">
      <div className="mb-1 text-[9px] uppercase text-slate-500">Resting liquidity heat</div>
      {asks.map((a) => row(a, "a"))}
      <div className="my-0.5 border-y border-slate-700 text-center font-mono text-[9px] text-slate-300">{fmtPrice(l.mid)} · {num(l.spreadBps, 2)}bp</div>
      {bids.map((b) => row(b, "b"))}
    </div>
  );
}

function ForecastPanel({ forecasts, stale, f30 }: { forecasts: Forecast[]; stale: boolean; f30: string }) {
  return (
    <Card title="Scalping forecast engine · calibrated probabilities" right={<span className="text-[10px] text-slate-500">Q10–Q90 conformal intervals</span>}>
      {stale ? <div className="text-xs text-rose-400">Market data stale — forecasts suspended.</div> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead className="text-slate-500"><tr className="border-b border-slate-800 text-left"><th className="py-1">Horizon</th><th>P(up)</th><th>E[move]</th><th>Q10</th><th>Q90</th><th>σ</th><th>Uncertainty</th><th>Liq. target</th><th>Edge vs cost</th><th>Model</th></tr></thead>
            <tbody>
              <tr className="border-b border-slate-900 text-slate-500"><td className="py-1">30s</td><td colSpan={9}>{f30}</td></tr>
              {forecasts.map((f) => (
                <tr key={f.horizonMin} className="border-b border-slate-900 font-mono">
                  <td className="py-1.5 font-sans">{f.horizonMin}m</td>
                  <td><div className="flex items-center gap-1"><span className={f.probUp > 0.5 ? "text-emerald-400" : "text-rose-400"}>{(f.probUp * 100).toFixed(1)}%</span><div className="h-1.5 w-12 rounded bg-rose-500/40"><div className="h-full rounded bg-emerald-500" style={{ width: `${f.probUp * 100}%` }} /></div></div></td>
                  <td className={f.expectedRetPct >= 0 ? "text-emerald-400" : "text-rose-400"}>{pct(f.expectedRetPct, 3)}</td>
                  <td>{fmtPrice(f.lowerPrice)}</td><td>{fmtPrice(f.upperPrice)}</td><td>{f.expectedVolPct.toFixed(3)}%</td>
                  <td className="font-sans"><Badge tone={f.uncertainty === "High" ? "amber" : f.uncertainty === "Moderate" ? "blue" : "green"}>{f.uncertainty}</Badge></td>
                  <td>{fmtPrice(f.liquidityTarget)}</td>
                  <td className="font-sans">{f.tradeable ? <Badge tone="green">exceeds cost</Badge> : <Badge tone={f.deployable ? "slate" : "red"}>{f.deployable ? `< ${f.costRetPct.toFixed(3)}% cost` : "no validated edge"}</Badge>}</td>
                  <td className="font-sans text-slate-400">{f.model}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[10px] text-slate-500">Probabilities are isotonic-calibrated on a held-out window. Scenarios: Bear = Q10, Base = E[P], Bull = Q90. A forecast is only marked tradeable when its expected move exceeds round-trip fees + spread by the optimised threshold and the horizon has a validated net-of-cost edge.</p>
        </div>
      )}
    </Card>
  );
}

function RegimePanel({ data }: { data: Analysis }) {
  const r = data.regime;
  if (!r) return <Card title="Market regime"><div className="text-xs text-slate-500">Insufficient candles.</div></Card>;
  const tone = r.direction === "Bullish" ? "green" : r.direction === "Bearish" ? "red" : "slate";
  return (
    <Card title="Market direction & regime engine">
      <div className="flex flex-wrap gap-1.5"><Badge tone={tone}>{r.direction}</Badge><Badge tone={r.volatility.startsWith("High") ? "amber" : "blue"}>{r.volatility}</Badge><Badge tone="violet">{r.phase}</Badge><Badge>HMM: {r.hmmState}</Badge></div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Stat label="Composite" value={num(r.score, 2)} tone={r.score > 0 ? "pos" : r.score < 0 ? "neg" : undefined} />
        <Stat label="Drift t(60)" value={r.components.driftT60} /><Stat label="Drift t(240)" value={r.components.driftT240} />
        <Stat label="Structure" value={r.components.structure > 0 ? "HH/HL" : r.components.structure < 0 ? "LH/LL" : "mixed"} />
        <Stat label="Efficiency" value={r.components.efficiencyRatio} /><Stat label="GARCH σ ratio" value={r.components.volRatio} />
        <Stat label="Flow imb." value={num(r.components.flowImbalance, 2)} /><Stat label="Book imb." value={num(r.components.bookImbalance, 2)} />
        <Stat label="GARCH persist." value={num(r.garch.persistence, 3)} />
      </div>
      <div className="mt-2 space-y-1">{r.hmm.map((s) => <div key={s.name} className="flex items-center gap-2 text-[10px]"><span className="w-16 text-slate-400">{s.name}</span><Bar value={s.prob} max={1} color="bg-violet-500" /><span className="w-10 text-right font-mono">{(s.prob * 100).toFixed(0)}%</span></div>)}</div>
    </Card>
  );
}

function LiquidityPanel({ data }: { data: Analysis }) {
  const l = data.liquidity;
  if (!l) return <Card title="Liquidity intelligence"><div className="text-xs text-amber-400">Live order book unavailable. Liquidity model is disabled rather than estimated.</div></Card>;
  return (
    <Card title="Liquidity intelligence (resting orders)">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Spread" value={`${num(l.spreadBps, 2)}bp`} /><Stat label="Bid depth" value={fmtUsd(l.totalBidUsd)} tone="pos" /><Stat label="Ask depth" value={fmtUsd(l.totalAskUsd)} tone="neg" />
        <Stat label="Imbalance" value={num(l.imbalance, 3)} tone={l.imbalance > 0 ? "pos" : "neg"} /><Stat label="HHI bid" value={num(l.concentration.bid, 3)} /><Stat label="HHI ask" value={num(l.concentration.ask, 3)} />
      </div>
      <div className="mt-2 text-[10px] text-slate-500">Imbalance by band</div>
      {l.bands.map((b) => <div key={b.pct} className="flex items-center gap-2 text-[10px]"><span className="w-10 text-slate-400">±{b.pct}%</span><div className="relative h-1.5 flex-1 rounded bg-slate-800"><div className={`absolute top-0 h-full ${b.imbalance >= 0 ? "left-1/2 bg-emerald-500" : "right-1/2 bg-rose-500"}`} style={{ width: `${Math.abs(b.imbalance) * 50}%` }} /></div><span className="w-12 text-right font-mono">{num(b.imbalance, 2)}</span></div>)}
      <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
        <div><div className="mb-1 text-rose-300">Upside (ask walls)</div>{l.upsideLiquidity.length ? l.upsideLiquidity.map((w) => <div key={w.price} className="flex justify-between font-mono"><span>{fmtPrice(w.price)}</span><span className="text-slate-500">{fmtUsd(w.notional)} · {w.distancePct.toFixed(2)}%</span></div>) : <span className="text-slate-500">none</span>}</div>
        <div><div className="mb-1 text-emerald-300">Downside (bid walls)</div>{l.downsideLiquidity.length ? l.downsideLiquidity.map((w) => <div key={w.price} className="flex justify-between font-mono"><span>{fmtPrice(w.price)}</span><span className="text-slate-500">{fmtUsd(w.notional)} · {w.distancePct.toFixed(2)}%</span></div>) : <span className="text-slate-500">none</span>}</div>
      </div>
      <div className="mt-2 text-[10px] text-slate-500">Expected price impact (walk-the-book)</div>
      <table className="w-full font-mono text-[10px]"><tbody>{l.impact.map((i) => <tr key={i.buy.usd}><td className="text-slate-400">{fmtUsd(i.buy.usd)}</td><td className="text-emerald-400">buy {i.buy.insufficient ? "insufficient" : `${num(i.buy.slippagePct, 4)}%`}</td><td className="text-rose-400">sell {i.sell.insufficient ? "insufficient" : `${num(i.sell.slippagePct, 4)}%`}</td></tr>)}</tbody></table>
      {l.dynamics && <div className="mt-2 text-[10px] text-slate-400">Δ bid {pct(l.dynamics.bidChangePct)} · Δ ask {pct(l.dynamics.askChangePct)} · cancelled near touch {l.dynamics.cancelledNearTouch.toFixed(0)} · replenished {l.dynamics.replenished.toFixed(0)}{l.dynamics.spoofSuspects.length > 0 && <span className="text-amber-400"> · {l.dynamics.spoofSuspects.length} large level(s) pulled (spoof-like, unconfirmed)</span>}</div>}
      {data.pools && <div className="mt-2 text-[10px] text-slate-400">Inferred stop pools — above: {data.pools.above.map((p) => fmtPrice(p.price)).join(", ") || "—"} · below: {data.pools.below.map((p) => fmtPrice(p.price)).join(", ") || "—"}{data.pools.recentSweeps.length > 0 && <> · sweeps: {data.pools.recentSweeps.map((s) => `${s.type} @${fmtPrice(s.price)}`).join(", ")}</>}</div>}
      {data.volumeProfile && <div className="text-[10px] text-slate-400">Executed-volume POC {fmtPrice(data.volumeProfile.poc)} · HVN {data.volumeProfile.hvn.slice(0, 3).map(fmtPrice).join(", ")}</div>}
    </Card>
  );
}

function FlowPanel({ data }: { data: Analysis }) {
  const f = data.flow;
  if (!f) return <Card title="Participant flow"><div className="text-xs text-amber-400">Recent trades unavailable.</div></Card>;
  const max = Math.max(...Object.values(f.buckets).map((b) => Math.max(b.buy, b.sell)), 1);
  return (
    <Card title={`Participant flow · last ${f.window.trades} prints`}>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Aggr. buy" value={fmtUsd(f.aggressiveBuyUsd)} tone="pos" /><Stat label="Aggr. sell" value={fmtUsd(f.aggressiveSellUsd)} tone="neg" /><Stat label="CVD" value={fmtUsd(f.cvd)} tone={f.cvd >= 0 ? "pos" : "neg"} />
        <Stat label="Flow imb." value={num(f.imbalance, 2)} /><Stat label="Large imb." value={num(f.largeImbalance, 2)} /><Stat label="Clustering" value={`${(f.clustering * 100).toFixed(0)}%`} />
      </div>
      <div className="mt-2 space-y-1">
        {(["small", "medium", "large", "extreme"] as const).map((k) => (
          <div key={k} className="grid grid-cols-[54px_1fr_1fr] items-center gap-1 text-[10px]">
            <span className="capitalize text-slate-400">{k}</span>
            <div className="flex justify-end"><div className="h-2 rounded-l bg-emerald-500" style={{ width: `${(f.buckets[k].buy / max) * 100}%` }} /></div>
            <div><div className="h-2 rounded-r bg-rose-500" style={{ width: `${(f.buckets[k].sell / max) * 100}%` }} /></div>
          </div>
        ))}
      </div>
      <div className="mt-1 text-[10px] text-slate-500">Thresholds: P50 {fmtUsd(f.thresholds.p50)} · P90 {fmtUsd(f.thresholds.p90)} · P99 {fmtUsd(f.thresholds.p99)}</div>
      {data.hawkes && <div className="mt-1 text-[10px] text-slate-400">Hawkes: baseline {num(data.hawkes.baseline, 2)}/s · branching {num(data.hawkes.branchingRatio, 2)} · intensity now {num(data.hawkes.intensityNow, 2)}/s ({num(data.hawkes.excitation, 1)}× baseline)</div>}
      {f.inferences.length > 0 && <ul className="mt-2 list-disc pl-4 text-[11px] text-sky-300">{f.inferences.map((s) => <li key={s}>{s}</li>)}</ul>}
      <p className="mt-2 text-[10px] italic text-slate-500">{f.disclaimer}</p>
    </Card>
  );
}

function RiskPanel({ data, forecasts, onResult }: { data: Analysis; forecasts: Forecast[]; onResult: (r: RiskResult | null) => void }) {
  const [f, setF] = useState({ side: "long" as "long" | "short", equity: 1000, riskPct: 1, maxCapitalPct: 25, leverage: 10, entry: "", stop: "", target1: "", target2: "", horizon: 5, minRR: 1.5, maxSlippagePct: 0.1 });
  const [res, setRes] = useState<RiskResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fc = useMemo(() => forecasts.find((x) => x.horizonMin === f.horizon) ?? null, [forecasts, f.horizon]);
  const run = async () => {
    setMsg(null);
    const body = { symbol: data.symbol, ...f, entry: Number(f.entry) || null, stop: Number(f.stop) || null, target1: Number(f.target1) || null, target2: Number(f.target2) || null, holdHours: f.horizon / 60, inRange: data.inRange, forecast: fc ? { probUp: fc.probUp, expectedRetPct: fc.expectedRetPct, lowerPct: fc.lowerPct, upperPct: fc.upperPct, deployable: fc.deployable, expectedVolPct: fc.expectedVolPct } : null };
    const r = await fetch("/api/risk", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
    if (r.error) { setMsg(r.error); return; }
    setRes(r); onResult(r);
  };
  const paper = async () => {
    if (!res) return;
    const r = await fetch("/api/paper", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol: data.symbol, side: res.side, entry: res.entry, stop: res.stop, target1: res.target1, target2: res.target2, qty: res.qty, fees: res.feesUsd }) }).then((x) => x.json());
    setMsg(r.error ?? `Paper trade #${r.trade.id} recorded.`);
  };
  const inp = "w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[11px] outline-none focus:border-sky-500";
  const N = (k: keyof typeof f, label: string, ph?: string) => <label className="text-[10px] text-slate-500">{label}<input className={inp} value={String(f[k])} placeholder={ph} onChange={(e) => setF({ ...f, [k]: typeof f[k] === "number" ? Number(e.target.value) : e.target.value })} /></label>;
  return (
    <Card title="Trade risk & position sizing">
      <div className="mb-2 flex gap-1">
        {(["long", "short"] as const).map((s) => <button key={s} onClick={() => setF({ ...f, side: s })} className={`flex-1 rounded py-1 text-xs ${f.side === s ? (s === "long" ? "bg-emerald-600" : "bg-rose-600") + " text-white" : "bg-slate-800 text-slate-400"}`}>{s.toUpperCase()}</button>)}
        <select value={f.horizon} onChange={(e) => setF({ ...f, horizon: Number(e.target.value) })} className="rounded border border-slate-700 bg-slate-950 px-1 text-[11px]">{[1, 3, 5, 15].map((h) => <option key={h} value={h}>{h}m model</option>)}</select>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {N("equity", "Equity $")}{N("riskPct", "Risk %")}{N("maxCapitalPct", "Max margin %")}
        {N("leverage", "Leverage")}{N("minRR", "Min R:R")}{N("maxSlippagePct", "Max slip %")}
        {N("entry", "Entry", fmtPrice(data.price))}{N("stop", "Stop", "auto (1.5σ)")}{N("target1", "T1", "auto")}
        {N("target2", "T2", "auto")}
      </div>
      <button onClick={run} className="mt-2 w-full rounded bg-sky-600 py-1.5 text-xs font-medium text-white hover:bg-sky-500">Evaluate trade</button>
      {msg && <div className="mt-1 text-[11px] text-amber-300">{msg}</div>}
      {res && (
        <div className="mt-2 space-y-2">
          <div className={`rounded border p-2 text-center text-sm font-bold ${res.decision === "NO TRADE" ? "border-rose-700 bg-rose-950/40 text-rose-300" : "border-emerald-700 bg-emerald-950/40 text-emerald-300"}`}>{res.decision}</div>
          {res.reasons.length > 0 && <ul className="list-disc pl-4 text-[10px] text-rose-300">{res.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Entry" value={fmtPrice(res.entry)} /><Stat label="Stop" value={fmtPrice(res.stop)} tone="neg" /><Stat label="Liq." value={fmtPrice(res.liquidationPrice)} sub={`${res.liquidationDistancePct.toFixed(2)}% away`} tone="warn" />
            <Stat label="T1" value={fmtPrice(res.target1)} tone="pos" sub={`R:R ${res.rr1.toFixed(2)}`} /><Stat label="T2" value={fmtPrice(res.target2)} tone="pos" sub={`R:R ${res.rr2.toFixed(2)}`} /><Stat label="Contracts" value={res.contracts} sub={`${num(res.qty, 4)} units`} />
            <Stat label="Notional" value={fmtUsd(res.notional)} /><Stat label="Margin" value={fmtUsd(res.margin)} sub={`${res.capitalRequiredPct.toFixed(1)}% equity`} /><Stat label="Max loss" value={fmtUsd(res.maxPermittedLoss)} sub={`at stop ${fmtUsd(res.lossAtStop)}`} />
            <Stat label="Fees" value={fmtUsd(res.feesUsd)} sub={`taker ${(res.takerFee * 100).toFixed(3)}%`} /><Stat label="Slippage" value={`${num(res.slippagePct, 4)}%`} sub={fmtUsd(res.slippageUsd)} /><Stat label="Funding" value={fmtUsd(res.fundingUsd)} sub={`${num(res.fundingRatePct, 4)}%/8h`} />
            <Stat label="Adverse 95%" value={fmtPrice(res.expectedAdverseMove)} /><Stat label="Leverage" value={`${res.leverageUsed}×`} sub={`max ${res.maxLeverage}×`} />
          </div>
          <div className="flex gap-1">
            <button onClick={paper} disabled={res.contracts < 1} className="flex-1 rounded bg-violet-700 py-1 text-[11px] text-white hover:bg-violet-600 disabled:opacity-40">Record as paper trade</button>
            <button onClick={() => { setRes(null); onResult(null); }} className="rounded bg-slate-800 px-2 py-1 text-[11px]">Clear</button>
          </div>
          <p className="text-[10px] text-slate-500">Isolated-margin liquidation estimate (excludes fees/funding buffers). Cross-margin requires private account data and is not computed. No live orders are ever sent.</p>
        </div>
      )}
    </Card>
  );
}

function PaperPanel({ symbol, risk }: { symbol: string; risk: RiskResult | null }) {
  const [rows, setRows] = useState<PaperRow[]>([]);
  const [sum, setSum] = useState<{ trades: number; netPnl: number; winRate: number | null } | null>(null);
  const load = useCallback(async () => { const r = await fetch(`/api/paper?symbol=${symbol}`).then((x) => x.json()); setRows(r.trades ?? []); setSum(r.summary ?? null); }, [symbol]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load, risk]);
  return (
    <Card title="Paper trading (auto-resolves stop / T2 at market)">
      {sum && <div className="mb-2 flex gap-4"><Stat label="Closed" value={sum.trades} /><Stat label="Net P&L" value={fmtUsd(sum.netPnl)} tone={sum.netPnl >= 0 ? "pos" : "neg"} /><Stat label="Win rate" value={sum.winRate == null ? "—" : `${(sum.winRate * 100).toFixed(0)}%`} /></div>}
      <table className="w-full text-[11px]"><thead className="text-slate-500"><tr className="text-left"><th>#</th><th>Side</th><th>Entry</th><th>Stop</th><th>T2</th><th>Qty</th><th>Status</th><th>P&L</th><th /></tr></thead>
        <tbody>{rows.map((t) => <tr key={t.id} className="border-t border-slate-900 font-mono"><td>{t.id}</td><td className={t.side === "long" ? "text-emerald-400" : "text-rose-400"}>{t.side}</td><td>{fmtPrice(t.entry)}</td><td>{fmtPrice(t.stop)}</td><td>{fmtPrice(t.target2)}</td><td>{num(t.qty, 4)}</td><td className="font-sans">{t.status}</td><td className={(t.pnl ?? t.unrealized ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtUsd(t.pnl ?? t.unrealized)}</td><td>{t.status === "open" && <button className="rounded bg-slate-800 px-1.5 font-sans" onClick={async () => { await fetch("/api/paper", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: t.id }) }); load(); }}>close</button>}</td></tr>)}</tbody>
      </table>
      {!rows.length && <div className="text-xs text-slate-500">No paper trades yet. Evaluate a trade and record it.</div>}
    </Card>
  );
}

function MonitorPanel({ data }: { data: Analysis }) {
  const d = data.drift;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Card title="Connectivity">
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(data.status).map(([k, v]) => <Stat key={k} label={k} value={String(v)} tone={v === "connected" || v === false ? "pos" : typeof v === "string" && v.startsWith("error") ? "neg" : undefined} />)}
        </div>
        <p className="mt-2 text-[10px] text-slate-500">Auto-refresh every 5s with retry/backoff. Data older than 180s is flagged stale and forecasts are suspended.</p>
      </Card>
      <Card title="Concept drift (PSI, last 480 bars vs training)">
        {d ? <>{d.featurePsi.map((p) => <div key={p.name} className="flex items-center gap-2 text-[11px]"><span className="w-28 truncate text-slate-400">{p.name}</span><Bar value={p.psi} max={1} color={p.psi > 0.5 ? "bg-amber-500" : "bg-emerald-500"} /><span className="w-10 text-right font-mono">{p.psi}</span></div>)}<div className="mt-2 text-[11px] text-sky-300">{d.recommendation}</div>{data.outOfRange.length > 0 && <div className="text-[11px] text-amber-400">Out-of-range features: {data.outOfRange.join(", ")}</div>}</> : <div className="text-xs text-slate-500">Model not loaded.</div>}
      </Card>
      <Card title="Live prediction tracking">
        {d ? <div className="grid grid-cols-2 gap-2"><Stat label="Resolved forecasts" value={d.live.resolved} /><Stat label="Directional hit rate" value={d.live.directionalHitRate == null ? "—" : `${(d.live.directionalHitRate * 100).toFixed(1)}%`} /><Stat label="Live Brier" value={num(d.live.brier, 4)} /><Stat label="Q10–Q90 coverage" value={d.live.intervalCoverage == null ? "—" : `${(d.live.intervalCoverage * 100).toFixed(1)}%`} sub="target 80%" /></div> : null}
        <p className="mt-2 text-[10px] text-slate-500">Each minute, forecasts for all horizons are logged and later resolved against realised prices.</p>
      </Card>
      <SelfTests />
    </div>
  );
}

function SelfTests() {
  const [r, setR] = useState<{ passed: number; total: number; tests: { name: string; pass: boolean; detail: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Engine self-tests (known-answer unit tests)" className="md:col-span-3" right={<button disabled={busy} onClick={async () => { setBusy(true); setR(await fetch("/api/selftest").then((x) => x.json())); setBusy(false); }} className="rounded bg-sky-700 px-2 py-0.5 text-[10px] text-white">{busy ? "running…" : "Run"}</button>}>
      {r ? (
        <div>
          <div className={`mb-2 text-sm ${r.passed === r.total ? "text-emerald-400" : "text-rose-400"}`}>{r.passed}/{r.total} passed</div>
          <div className="grid gap-x-4 md:grid-cols-2">{r.tests.map((t) => <div key={t.name} className="flex justify-between gap-2 border-b border-slate-900 py-0.5 text-[11px]"><span className={t.pass ? "text-slate-300" : "text-rose-400"}>{t.pass ? "✓" : "✗"} {t.name}</span><span className="truncate font-mono text-slate-500">{t.detail}</span></div>)}</div>
        </div>
      ) : <div className="text-xs text-slate-500">Validates OLS/Ridge/Lasso/Huber/quantile/logistic/isotonic/GBM, purged walk-forward splits, Bayesian optimisation, GARCH & HMM recovery, book impact, risk sizing, liquidation, cost-aware backtest and feature causality.</div>}
    </Card>
  );
}

function ProfilePanel({ p }: { p: Profile }) {
  const maxH = Math.max(...p.history.hourlyVolPct, 1e-9);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Card title="Data sources & quality">
        {Object.entries(p.sources).map(([k, v]) => <div key={k} className="flex justify-between gap-2 border-b border-slate-900 py-0.5 text-[11px]"><span className="text-slate-500">{k}</span><span className={`text-right ${/unavail|FAIL/i.test(v) ? "text-amber-400" : "text-emerald-300"}`}>{v}</span></div>)}
        <div className="mt-2 grid grid-cols-3 gap-2">{Object.entries(p.dataQuality).map(([k, v]) => <Stat key={k} label={k} value={v} />)}</div>
      </Card>
      <Card title="30-day statistics">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="30d return" value={pct(p.history.ret30dPct)} tone={p.history.ret30dPct >= 0 ? "pos" : "neg"} /><Stat label="Ann. vol" value={`${p.history.annualisedVolPct.toFixed(1)}%`} /><Stat label="Kurtosis" value={p.history.kurtosis.toFixed(1)} />
          <Stat label="1m σ" value={`${p.history.vol1mPct.toFixed(4)}%`} /><Stat label="Median 1m range" value={`${p.history.medianRange1mPct.toFixed(4)}%`} /><Stat label="Mean funding" value={p.history.fundingMean == null ? "n/a" : num(p.history.fundingMean, 5)} />
        </div>
        <div className="mt-2 text-[10px] text-slate-500">Intraday volatility by UTC hour</div>
        <div className="flex h-12 items-end gap-[2px]">{p.history.hourlyVolPct.map((v, i) => <div key={i} title={`${i}:00 UTC ${v}%`} className="flex-1 bg-sky-600/70" style={{ height: `${(v / maxH) * 100}%` }} />)}</div>
        <div className="mt-2 text-[10px] text-slate-500">GARCH(1,1): α {num(p.regime.garch.alpha, 3)} β {num(p.regime.garch.beta, 3)} · half-life {num(p.regime.garch.halfLifeBars5m, 1)} bars(5m)</div>
      </Card>
      <Card title="Limitations (read before use)">
        <ul className="list-disc space-y-1 pl-4 text-[11px] text-amber-200/80">{p.limitations.map((l) => <li key={l}>{l}</li>)}<li>{p.forecast30s}</li></ul>
      </Card>
    </div>
  );
}

function TvPanel() {
  const [rows, setRows] = useState<{ id: number; symbol: string | null; payload: Record<string, unknown>; createdAt: string }[]>([]);
  useEffect(() => { fetch("/api/webhook/tradingview").then((x) => x.json()).then((r) => setRows(r.signals ?? [])); }, []);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Card title="Official TradingView alert webhook">
        <p className="text-[11px] text-slate-400">In TradingView → Alert → Notifications → Webhook URL, paste:</p>
        <code className="mt-1 block break-all rounded bg-black/60 p-2 text-[11px] text-sky-300">{origin}/api/webhook/tradingview</code>
        <p className="mt-2 text-[11px] text-slate-400">Alert message (JSON):</p>
        <pre className="mt-1 overflow-x-auto rounded bg-black/60 p-2 text-[10px] text-slate-300">{`{"ticker":"{{exchange}}:{{ticker}}","price":{{close}},"time":"{{timenow}}","signal":"your_pine_signal","token":"<IRA_WEBHOOK_TOKEN if set>"}`}</pre>
        <p className="mt-2 text-[10px] text-slate-500">Webhooks are an official TradingView feature (paid plans). Signals are stored for research and never trigger orders.</p>
      </Card>
      <Card title="Received signals">
        {rows.length ? rows.map((r) => <div key={r.id} className="border-b border-slate-900 py-1 font-mono text-[10px]"><span className="text-slate-500">{new Date(r.createdAt).toLocaleString()}</span> <span className="text-sky-300">{r.symbol}</span> {JSON.stringify(r.payload).slice(0, 140)}</div>) : <div className="text-xs text-slate-500">No webhook signals received yet.</div>}
      </Card>
    </div>
  );
}
