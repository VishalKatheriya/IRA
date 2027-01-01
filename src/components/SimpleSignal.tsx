"use client";
import { useMemo } from "react";
import type { Analysis, Forecast, RiskResult } from "@/lib/types";
import { Badge, fmtPrice, fmtUsd } from "./ui";

interface Props {
  data: Analysis;
  forecasts: Forecast[];
  risk: RiskResult | null;
  onPaper: () => void;
  paperMsg: string | null;
}

/**
 * Beginner-friendly signal card: one clear BUY / SELL / WAIT decision,
 * entry + stop-loss + targets, and plain-English reasons.
 * The direction comes from the calibrated forecast; strength comes from
 * whether the model has a validated edge after fees and whether trend + flow agree.
 */
export default function SimpleSignal({ data, forecasts, risk, onPaper, paperMsg }: Props) {
  const best = useMemo(
    () => forecasts.find((f) => f.tradeable) ?? forecasts.find((f) => f.horizonMin === 5) ?? forecasts.find((f) => f.horizonMin === 3) ?? forecasts[0] ?? null,
    [forecasts]
  );
  if (!best) return null;

  const buy = best.probUp >= 0.5;
  const regime = data.regime;
  const regimeDir = regime?.direction;
  const regimeAgrees = regimeDir === "Bullish" ? buy : regimeDir === "Bearish" ? !buy : false;
  const flow = data.flow;
  const flowAgrees = flow ? (buy ? flow.imbalance > 0 : flow.imbalance < 0) : false;

  let strength: "STRONG" | "WEAK" | "NO TRADE";
  let noTradeWhy = "";
  if (best.tradeable) strength = "STRONG";
  else if (!best.deployable) { strength = "NO TRADE"; noTradeWhy = "The model has no proven edge after fees for this coin right now — trading would likely lose money to fees."; }
  else if (regimeAgrees && flowAgrees) strength = "WEAK";
  else { strength = "NO TRADE"; noTradeWhy = "Trend, buyer/seller flow and the model disagree — no clear setup."; }

  const showTrade = strength !== "NO TRADE";
  const banner = !showTrade
    ? { text: "WAIT", cls: "bg-slate-800 text-slate-300 border-slate-600", emoji: "⏸" }
    : buy
      ? { text: strength === "STRONG" ? "BUY" : "BUY (weak)", cls: "bg-emerald-600 text-white border-emerald-500", emoji: "🟢" }
      : { text: strength === "STRONG" ? "SELL" : "SELL (weak)", cls: "bg-rose-600 text-white border-rose-500", emoji: "🔴" };

  const reasons: string[] = [];
  if (regimeDir) reasons.push(`Trend is ${regimeDir.toLowerCase()} (${regime.phase.toLowerCase()}).`);
  if (flow) reasons.push(flow.imbalance > 0.05 ? "Buyers are more active than sellers." : flow.imbalance < -0.05 ? "Sellers are more active than buyers." : "Buying and selling are balanced right now.");
  reasons.push(`Model says ${(best.probUp * 100).toFixed(0)}% chance price goes ${buy ? "up" : "down"} in the next ${best.horizonMin} minutes.`);
  reasons.push(best.exceedsCost ? "Expected move is bigger than fees — worth trading." : "Expected move is smaller than fees — not worth the cost.");
  const liq = data.liquidity;
  if (liq) {
    if (buy && liq.upsideLiquidity[0]) reasons.push(`Big sell orders are waiting above price at ${fmtPrice(liq.upsideLiquidity[0].price)} — price may slow down there.`);
    if (!buy && liq.downsideLiquidity[0]) reasons.push(`Big buy orders are waiting below price at ${fmtPrice(liq.downsideLiquidity[0].price)} — price may slow down there.`);
  }

  const support = data.pools?.below[0]?.price ?? liq?.downsideLiquidity[0]?.price ?? null;
  const resistance = data.pools?.above[0]?.price ?? liq?.upsideLiquidity[0]?.price ?? null;
  const gain1 = risk ? risk.rr1 * risk.lossAtStop : null;
  const gain2 = risk ? risk.rr2 * risk.lossAtStop : null;

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className={`rounded-lg border px-6 py-3 text-center ${banner.cls}`}>
          <div className="text-3xl font-extrabold tracking-wide">{banner.emoji} {banner.text}</div>
          <div className="text-[10px] opacity-80">{strength === "STRONG" ? "Strong signal" : strength === "WEAK" ? "Weak signal — trade small" : "No clear setup"}</div>
        </div>
        <div className="min-w-[220px] flex-1">
          <div className="text-sm font-medium text-slate-200">Next {best.horizonMin} minutes · {best.model}</div>
          <div className="text-xs text-slate-400">
            Chance of going {buy ? "up" : "down"}: <b className={buy ? "text-emerald-400" : "text-rose-400"}>{(best.probUp * 100).toFixed(0)}%</b>
          </div>
          {strength === "NO TRADE" && <div className="mt-1 text-xs text-amber-300">{noTradeWhy}</div>}
        </div>
        <div className="flex flex-col gap-1">
          <Badge tone={best.deployable ? "green" : "red"}>{best.deployable ? "Edge after fees: yes" : "Edge after fees: no"}</Badge>
          <Badge tone={data.inRange ? "green" : "red"}>{data.inRange ? "Market normal" : "Market unusual"}</Badge>
        </div>
      </div>

      {risk ? (
        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          <Level label="Entry" value={fmtPrice(risk.entry)} cls="text-slate-100" />
          <Level label="Stop Loss (SL)" value={fmtPrice(risk.stop)} cls="text-rose-400" sub="exit if wrong" />
          <Level label="Target 1 (TP1)" value={fmtPrice(risk.target1)} cls="text-emerald-400" sub={gain1 != null ? `make ${fmtUsd(gain1)}` : undefined} />
          <Level label="Target 2 (TP2)" value={fmtPrice(risk.target2)} cls="text-emerald-400" sub={gain2 != null ? `make ${fmtUsd(gain2)}` : undefined} />
        </div>
      ) : (
        <div className="mt-4 text-xs text-slate-500">Calculating entry, stop-loss and targets…</div>
      )}

      {risk && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
          <span>You risk <b className="text-slate-200">{fmtUsd(risk.maxPermittedLoss)}</b> ({risk.contracts} contracts)</span>
          <span>Fees: {fmtUsd(risk.feesUsd)}</span>
          <span>Slippage: {risk.slippagePct.toFixed(3)}%</span>
          <span>Liquidation: {fmtPrice(risk.liquidationPrice)} ({risk.liquidationDistancePct.toFixed(1)}% away)</span>
          {risk.decision === "NO TRADE" && <span className="text-rose-300">Risk check says NO TRADE: {risk.reasons[0]}</span>}
        </div>
      )}

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Why this signal?</div>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-300">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Key levels (range)</div>
          <div className="space-y-0.5 text-xs">
            <div className="flex justify-between"><span className="text-rose-300">Resistance above</span><span className="font-mono">{fmtPrice(resistance)}</span></div>
            <div className="flex justify-between"><span className="text-emerald-300">Support below</span><span className="font-mono">{fmtPrice(support)}</span></div>
            {data.volumeProfile && <div className="flex justify-between"><span className="text-amber-300">Most traded price (POC)</span><span className="font-mono">{fmtPrice(data.volumeProfile.poc)}</span></div>}
          </div>
          <button onClick={onPaper} disabled={!risk || risk.contracts < 1} className="mt-2 w-full rounded bg-violet-700 py-1.5 text-xs font-medium text-white hover:bg-violet-600 disabled:opacity-40">
            Record as paper trade
          </button>
          {paperMsg && <div className="mt-1 text-[11px] text-emerald-300">{paperMsg}</div>}
          <p className="mt-1 text-[10px] text-slate-500">Paper trade = practice only, no real money. Entry, SL and TP lines are drawn on the chart below.</p>
        </div>
      </div>
    </section>
  );
}

function Level({ label, value, cls, sub }: { label: string; value: string; cls: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-center">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`font-mono text-lg ${cls}`}>{value}</div>
      {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}
