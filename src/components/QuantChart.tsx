"use client";
import { useEffect, useRef } from "react";
import {
  createChart, CandlestickSeries, HistogramSeries, LineSeries, createSeriesMarkers, LineStyle,
  type IChartApi, type ISeriesApi, type UTCTimestamp, type IPriceLine, type ISeriesMarkersPluginApi, type Time, type SeriesMarker,
} from "lightweight-charts";
import type { Analysis, Forecast, RiskResult } from "@/lib/types";

interface Props { data: Analysis; forecasts: Forecast[]; risk: RiskResult | null; layers: Record<string, boolean>; height?: number }

export default function QuantChart({ data, forecasts, risk, layers, height = 460 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const api = useRef<{
    chart: IChartApi; candles: ISeriesApi<"Candlestick">; delta: ISeriesApi<"Histogram">; cvd: ISeriesApi<"Line">;
    up: ISeriesApi<"Line">; lo: ISeriesApi<"Line">; mid: ISeriesApi<"Line">; markers: ISeriesMarkersPluginApi<Time>; lines: IPriceLine[];
  } | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { color: "#0b1220" }, textColor: "#94a3b8", fontSize: 11, panes: { separatorColor: "#1e293b" } },
      grid: { vertLines: { color: "#111c2e" }, horzLines: { color: "#111c2e" } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: "#1e293b", rightOffset: 4 },
      rightPriceScale: { borderColor: "#1e293b" },
      crosshair: { mode: 0 },
    });
    const candles = chart.addSeries(CandlestickSeries, { upColor: "#10b981", downColor: "#f43f5e", wickUpColor: "#10b981", wickDownColor: "#f43f5e", borderVisible: false });
    const up = chart.addSeries(LineSeries, { color: "#38bdf8", lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, title: "Q90" });
    const lo = chart.addSeries(LineSeries, { color: "#38bdf8", lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, title: "Q10" });
    const mid = chart.addSeries(LineSeries, { color: "#a78bfa", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: "E[P]" });
    const delta = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, title: "Vol Δ (candle proxy)" }, 1);
    const cvd = chart.addSeries(LineSeries, { color: "#f59e0b", lineWidth: 2, priceFormat: { type: "volume" }, title: "CVD (live trades)" }, 2);
    const panes = chart.panes();
    panes[1]?.setHeight(80); panes[2]?.setHeight(80);
    const markers = createSeriesMarkers(candles, []);
    api.current = { chart, candles, delta, cvd, up, lo, mid, markers, lines: [] };
    return () => { chart.remove(); api.current = null; };
  }, [data.symbol]);

  useEffect(() => {
    const a = api.current; if (!a) return;
    const cs = data.candles;
    if (!cs.length) return;
    a.candles.setData(cs.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    a.delta.setData(layers.delta ? cs.map((c) => ({ time: c.time as UTCTimestamp, value: Math.sign(c.close - c.open) * c.volume, color: c.close >= c.open ? "#10b98188" : "#f43f5e88" })) : []);

    // CVD from live trades, aggregated per minute so it aligns with candles
    const cvdMap = new Map<number, number>();
    for (const p of data.flow?.cvdSeries ?? []) cvdMap.set(Math.floor(p.ts / 60000) * 60, p.cvd);
    const candleTimes = new Set(cs.map((c) => c.time));
    a.cvd.setData(layers.cvd ? [...cvdMap.entries()].filter(([t]) => candleTimes.has(t)).sort((x, y) => x[0] - y[0]).map(([t, v]) => ({ time: t as UTCTimestamp, value: v })) : []);

    // Forecast cone: interpolate between horizons for each future minute
    const last = cs[cs.length - 1];
    if (layers.forecast && forecasts.length) {
      const fs = [...forecasts].sort((x, y) => x.horizonMin - y.horizonMin);
      const pts = (key: "upperPrice" | "lowerPrice" | "expectedPrice") => {
        const out = [{ time: last.time as UTCTimestamp, value: last.close }];
        let prevH = 0, prevV = last.close;
        for (const f of fs) {
          for (let m = prevH + 1; m <= f.horizonMin; m++) out.push({ time: (last.time + m * 60) as UTCTimestamp, value: prevV + ((f[key] - prevV) * (m - prevH)) / (f.horizonMin - prevH) });
          prevH = f.horizonMin; prevV = f[key];
        }
        return out;
      };
      a.up.setData(pts("upperPrice")); a.lo.setData(pts("lowerPrice")); a.mid.setData(pts("expectedPrice"));
    } else { a.up.setData([]); a.lo.setData([]); a.mid.setData([]); }

    // Large-volume trade markers (minute-aggregated)
    const mk: SeriesMarker<Time>[] = [];
    if (layers.large) {
      const agg = new Map<number, { buy: number; sell: number }>();
      for (const m of data.flow?.largeMarkers ?? []) { const t = Math.floor(m.ts / 60000) * 60; const e = agg.get(t) ?? { buy: 0, sell: 0 }; e[m.side as "buy" | "sell"] += m.notional; agg.set(t, e); }
      for (const [t, e] of [...agg.entries()].sort((x, y) => x[0] - y[0])) {
        if (!candleTimes.has(t)) continue;
        const buy = e.buy >= e.sell;
        mk.push({ time: t as UTCTimestamp, position: buy ? "belowBar" : "aboveBar", color: buy ? "#22c55e" : "#ef4444", shape: buy ? "arrowUp" : "arrowDown", text: `L ${(Math.max(e.buy, e.sell) / 1000).toFixed(0)}K` });
      }
    }
    a.markers.setMarkers(mk);

    // Price lines: liquidity heat (resting orders), pools (inferred), POC (executed), risk levels
    a.lines.forEach((l) => a.candles.removePriceLine(l));
    a.lines = [];
    const add = (price: number | null | undefined, color: string, title: string, style: LineStyle = LineStyle.Solid, width: 1 | 2 | 3 = 1) => {
      if (price == null || !Number.isFinite(price)) return;
      a.lines.push(a.candles.createPriceLine({ price, color, lineWidth: width, lineStyle: style, axisLabelVisible: true, title }));
    };
    const liq = data.liquidity;
    if (layers.liquidity && liq) {
      const maxN = Math.max(1, ...liq.upsideLiquidity.map((w) => w.notional), ...liq.downsideLiquidity.map((w) => w.notional));
      const alpha = (n: number) => Math.round(80 + (n / maxN) * 175).toString(16).padStart(2, "0");
      liq.upsideLiquidity.forEach((w) => add(w.price, `#f43f5e${alpha(w.notional)}`, `ASK wall ${(w.notional / 1000).toFixed(0)}K`, LineStyle.Solid, w.notional > maxN * 0.6 ? 3 : 2));
      liq.downsideLiquidity.forEach((w) => add(w.price, `#10b981${alpha(w.notional)}`, `BID wall ${(w.notional / 1000).toFixed(0)}K`, LineStyle.Solid, w.notional > maxN * 0.6 ? 3 : 2));
    }
    if (layers.pools && data.pools) {
      data.pools.above.slice(0, 2).forEach((p) => add(p.price, "#fb7185aa", "Buy-side pool (inferred)", LineStyle.Dotted));
      data.pools.below.slice(0, 2).forEach((p) => add(p.price, "#34d399aa", "Sell-side pool (inferred)", LineStyle.Dotted));
    }
    if (layers.poc && data.volumeProfile) add(data.volumeProfile.poc, "#eab308aa", "POC (executed vol)", LineStyle.LargeDashed);
    if (risk) {
      add(risk.entry, "#e2e8f0", "ENTRY", LineStyle.Solid, 2);
      add(risk.stop, "#ef4444", "STOP", LineStyle.Solid, 2);
      add(risk.target1, "#22c55e", "T1", LineStyle.Dashed, 2);
      add(risk.target2, "#16a34a", "T2", LineStyle.Dashed, 2);
      add(risk.liquidationPrice, "#f97316", "LIQ", LineStyle.Dotted, 1);
    }
  }, [data, forecasts, risk, layers]);

  return <div ref={ref} style={{ height }} className="w-full" />;
}
