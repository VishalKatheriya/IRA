import { db } from "@/db";
import { loadingJobs, instrumentProfiles, modelVersions, forecastLog, l2Snapshots } from "@/db/schema";
import { and, eq, lte, desc } from "drizzle-orm";
import * as D from "./delta";
import type { Candle, L2Book, Product } from "./delta";
import { buildFeatures, forwardReturns, fitScaler, applyScaler, correlationPruning, FEATURE_NAMES, psi, Scaler } from "./features";
import { trainCandidates, recursiveFeatureElimination, olsDiagnostics, permutationImportance, costAwareBacktest } from "./automl";
import { fitGarch, fitHMM, fitHawkes, classifyRegime } from "./regime";
import { analyseBook, analyseFlow, volumeProfile, swingPools } from "./microstructure";
import type { Model } from "./models";
import { mean, std, quantile, Vec } from "./linalg";

export const HORIZONS = [1, 3, 5, 15];

interface DeployedHorizon {
  h: number; model: Model; calibrate: (s: number) => number; q10: Model; q90: Model; adj: number;
  deployable: boolean; threshold: number; costRet: number; residStd: number;
}
interface Deployed {
  symbol: string; product: Product; scaler: Scaler; keep: number[]; names: string[];
  ranges: { lo: number; hi: number }[]; trainFeatureSample: number[][]; horizons: DeployedHorizon[]; trainedAt: number; version: number;
}
type Store = { deployed: Map<string, Deployed>; prevBook: Map<string, L2Book>; running: Map<string, number>; lastLog: Map<string, number>; lastSnap: Map<string, number> };
const g = globalThis as typeof globalThis & { __ira?: Store };
export const store: Store = g.__ira ?? (g.__ira = { deployed: new Map(), prevBook: new Map(), running: new Map(), lastLog: new Map(), lastSnap: new Map() });

// ---------------- Loading pipeline ----------------
export async function startLoading(input: string): Promise<number> {
  const mapped = await D.mapTradingViewSymbol(input);
  const existing = store.running.get(mapped.symbol);
  if (existing) return existing;
  const [job] = await db.insert(loadingJobs).values({ symbol: mapped.symbol, stage: "init", progress: 0, log: [`Resolved ${mapped.tvSymbol} → Delta Exchange ${mapped.symbol}. ${mapped.note}`] }).returning();
  store.running.set(mapped.symbol, job.id);
  runLoading(job.id, mapped.symbol, mapped.tvSymbol, mapped.product).catch(async (e) => {
    await db.update(loadingJobs).set({ status: "failed", error: String(e?.message ?? e), updatedAt: new Date() }).where(eq(loadingJobs.id, job.id));
  }).finally(() => store.running.delete(mapped.symbol));
  return job.id;
}

async function runLoading(jobId: number, symbol: string, tvSymbol: string, product: Product) {
  const logs: string[] = [`Resolved ${tvSymbol} → Delta Exchange ${symbol}.`];
  const stats: Record<string, unknown> = { sources: {} as Record<string, string> };
  const sources = stats.sources as Record<string, string>;
  const upd = async (stage: string, progress: number, msg?: string) => {
    if (msg) logs.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
    await db.update(loadingJobs).set({ stage, progress, log: logs, stats, updatedAt: new Date() }).where(eq(loadingJobs.id, jobId));
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // 1. Historical OHLCV (30 calendar days, 1m)
  const end = Math.floor(Date.now() / 1000);
  const start = end - 30 * 86400;
  const chunk = 4000 * 60;
  let raw: Candle[] = [];
  const nChunks = Math.ceil((end - start) / chunk);
  for (let k = 0; k < nChunks; k++) {
    const s = start + k * chunk, e = Math.min(end, s + chunk);
    try { raw = raw.concat(await D.getCandles(symbol, "1m", s, e)); } catch (err) { logs.push(`Chunk ${k + 1} failed: ${String(err)}`); }
    stats.candlesFetched = raw.length;
    await upd("Collecting 30-day OHLCV (1m)", 2 + (k / nChunks) * 18, k === nChunks - 1 ? `Fetched ${raw.length} raw 1m candles in ${nChunks} requests` : undefined);
  }
  sources.ohlcv = raw.length ? "OK — Delta /history/candles 1m" : "FAILED";
  if (raw.length < 2000) throw new Error(`Insufficient historical candles (${raw.length}). Cannot initialise.`);

  // 2. Funding / mark / OI history (where the API offers it)
  const tryHist = async (pref: string, res: string) => { try { const r = await D.getCandles(`${pref}:${symbol}`, res, start, end); return r.length ? r : null; } catch { return null; } };
  const funding = await tryHist("FUNDING", "1h");
  sources.funding = funding ? `OK — ${funding.length} hourly points` : "Unavailable";
  const oi = await tryHist("OI", "1h");
  sources.openInterest = oi ? `OK — ${oi.length} hourly points` : "Historical OI unavailable via public API (live OI from ticker only)";
  sources.trades = "Historical trades unavailable via public REST — live recent trades only; accumulating";
  sources.orderBook = "Historical L2 unavailable — live snapshots are being accumulated for future research. No L2 history is fabricated.";
  await upd("Funding / OI / microstructure availability", 22, `Funding: ${sources.funding}. OI: ${sources.openInterest}.`);

  // 3. Validation & normalisation
  const byT = new Map<number, Candle>();
  let dups = 0, badOhlc = 0;
  for (const c of raw) { if (byT.has(c.time)) dups++; if (c.low > Math.min(c.open, c.close) + 1e-12 || c.high < Math.max(c.open, c.close) - 1e-12 || c.close <= 0) { badOhlc++; continue; } byT.set(c.time, c); }
  const sorted = [...byT.values()].sort((a, b) => a.time - b.time);
  const candles: Candle[] = [];
  let filled = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) { for (let t = sorted[i - 1].time + 60; t < sorted[i].time; t += 60) { const p = sorted[i - 1].close; candles.push({ time: t, open: p, high: p, low: p, close: p, volume: 0 }); filled++; } }
    candles.push(sorted[i]);
  }
  const missingPct = (filled / candles.length) * 100;
  const lr = candles.slice(1).map((c, i) => Math.log(c.close / candles[i].close));
  const sd = std(lr);
  const outliers = lr.filter((r) => Math.abs(r) > 12 * sd).length;
  const coverageDays = (candles[candles.length - 1].time - candles[0].time) / 86400;
  const dq = { rawCandles: raw.length, duplicates: dups, invalidOhlc: badOhlc, noTradeMinutesFilled: filled, missingPct: +missingPct.toFixed(2), outlierReturns: outliers, coverageDays: +coverageDays.toFixed(2), bars: candles.length };
  stats.dataQuality = dq;
  const dqPass = missingPct < 40 && coverageDays > 20 && badOhlc < raw.length * 0.01;
  stats.dataQualityPass = dqPass;
  await upd("Validating timestamps, duplicates, gaps", 28, `Validation: ${dups} duplicates removed, ${filled} no-trade minutes carried forward with zero volume (${missingPct.toFixed(1)}%), ${outliers} outlier returns flagged. ${dqPass ? "PASS" : "DEGRADED"}`);

  // 4. Historical statistics
  const hourly = Array.from({ length: 24 }, (_, hr) => { const xs = lr.filter((_, i) => new Date(candles[i + 1].time * 1000).getUTCHours() === hr); return +(std(xs) * 100).toFixed(4); });
  const r5 = candles.filter((_, i) => i % 5 === 0).map((c) => c.close);
  const lr5 = r5.slice(1).map((v, i) => Math.log(v / r5[i]));
  const histStats = {
    lastPrice: candles[candles.length - 1].close, ret30dPct: (candles[candles.length - 1].close / candles[0].close - 1) * 100,
    vol1mPct: sd * 100, annualisedVolPct: sd * Math.sqrt(525600) * 100, kurtosis: mean(lr.map((r) => r ** 4)) / (sd ** 4 || 1),
    avgVolume1m: mean(candles.map((c) => c.volume)), medianRange1mPct: quantile(candles.map((c) => (c.high - c.low) / c.close * 100), 0.5),
    hourlyVolPct: hourly, fundingMean: funding ? mean(funding.map((f) => f.close)) : null,
  };
  stats.history = histStats;
  await upd("Computing historical statistics", 32, `30d return ${histStats.ret30dPct.toFixed(2)}%, annualised vol ${histStats.annualisedVolPct.toFixed(1)}%, kurtosis ${histStats.kurtosis.toFixed(1)}`);

  // 5. Regime models
  await tick();
  const garch = fitGarch(lr5.slice(-6000));
  const hmm = fitHMM(lr5.slice(-3000));
  stats.regime = { garch: { alpha: garch.alpha, beta: garch.beta, persistence: garch.persistence, halfLifeBars5m: garch.halfLife, currentVol5mPct: garch.currentVol * 100, uncondVol5mPct: garch.uncondVol * 100 }, hmm: hmm.states };
  await upd("Fitting GARCH(1,1) and 3-state HMM regimes", 38, `GARCH α=${garch.alpha.toFixed(3)} β=${garch.beta.toFixed(3)}; HMM current state: ${hmm.current.name}`);

  // 6. Features
  const { X: Xall, validFrom } = buildFeatures(candles);
  const names = [...FEATURE_NAMES];
  await upd("Generating instrument-specific features", 45, `${names.length} causal features × ${Xall.length - validFrom} rows`);
  const maxH = Math.max(...HORIZONS);
  const rowsIdx: number[] = [];
  for (let i = validFrom; i < candles.length - maxH; i++) rowsIdx.push(i);
  const useIdx = rowsIdx.slice(-36000);
  const nTrainForScaler = Math.floor(useIdx.length * 0.7);
  const scaler = fitScaler(useIdx.slice(0, nTrainForScaler).map((i) => Xall[i]));
  const Xs = useIdx.map((i) => applyScaler(scaler, Xall[i]));
  const prune = correlationPruning(Xs.slice(0, nTrainForScaler), names);
  const y5 = forwardReturns(candles, 5);
  const rfe = recursiveFeatureElimination(Xs.slice(0, nTrainForScaler).map((r) => prune.keep.map((j) => r[j])), useIdx.slice(0, nTrainForScaler).map((i) => y5[i]), prune.keep.map((j) => names[j]), 5);
  const keep = rfe.keep.map((k) => prune.keep[k]);
  const keptNames = keep.map((j) => names[j]);
  const X = Xs.map((r) => keep.map((j) => r[j]));
  const ranges = keep.map((_, k) => { const col = X.slice(0, nTrainForScaler).map((r) => r[k]); return { lo: quantile(col, 0.005), hi: quantile(col, 0.995) }; });
  stats.features = { total: names.length, multicollinearDropped: prune.dropped, rfePath: rfe.path, selected: keptNames };
  await upd("Feature selection (correlation pruning + RFE)", 52, `Dropped ${prune.dropped.length} collinear features; RFE kept ${keptNames.length}: ${keptNames.join(", ")}`);

  // Diagnostics on h=5 dev set
  const diag = olsDiagnostics(X.slice(0, nTrainForScaler), useIdx.slice(0, nTrainForScaler).map((i) => y5[i]), keptNames);
  stats.diagnostics = diag;

  // 7. Model training per horizon
  const prevVersion = (await db.select().from(instrumentProfiles).where(eq(instrumentProfiles.symbol, symbol)))[0]?.modelVersion ?? 0;
  const version = prevVersion + 1;
  const book = await D.getL2(symbol).catch(() => null);
  const bookA = book ? analyseBook(book, product.contractValue) : null;
  const spreadRet = bookA ? bookA.spread / bookA.mid : histStats.medianRange1mPct / 100 / 4;
  const costRet = 2 * product.takerFee + spreadRet; // round-trip taker fees + spread crossing
  const horizonsOut: DeployedHorizon[] = [];
  const horizonReports: unknown[] = [];
  for (let hi = 0; hi < HORIZONS.length; hi++) {
    const h = HORIZONS[hi];
    const yh = forwardReturns(candles, h);
    const y = useIdx.map((i) => yh[i]);
    await upd(`Training & optimising models — ${h}m horizon`, 55 + hi * 10, `Horizon ${h}m: training 13 candidate models with walk-forward CV…`);
    await tick();
    const res = trainCandidates(X, y, h, (s) => logs.push(`  ${h}m · ${s}`));
    // Adaptive threshold optimisation on calibration window, evaluated on test window
    const n = X.length, nDev = Math.floor(n * 0.7), nCal = Math.floor(n * 0.15);
    const calX = X.slice(nDev, nDev + nCal - h), calY = y.slice(nDev, nDev + nCal - h);
    const calMu = calX.map((x) => res.deployed.predict(x));
    let bestTh = { th: 1.5, net: -Infinity };
    for (const th of [1, 1.5, 2, 3, 5]) { const b = costAwareBacktest(calY, calMu, costRet, th, h); if (b.trades >= 5 && b.netReturn > bestTh.net) bestTh = { th, net: b.netReturn }; }
    const testMu = res.test.X.map((x) => res.deployed.predict(x));
    const bt = costAwareBacktest(res.test.y, testMu, costRet, bestTh.th, h);
    const gross = costAwareBacktest(res.test.y, testMu, 0, 0.000001, h);
    const resid = res.test.y.map((v, i) => v - testMu[i]);
    const best = res.results.filter((r) => r.accepted).sort((a, b) => a.testRmse - b.testRmse)[0];
    // Statistical edge: beats random walk OOS with significant direction. Economic edge: positive net return AFTER fees+spread.
    const statisticalEdge = !!best && res.ensemble.skillVsZero > -0.001 && res.ensemble.dirPValue < 0.05;
    const economicEdge = bt.trades >= 20 && bt.netReturn > 0 && bt.avgNet > 0;
    const calibrated = res.calibration.brier <= res.calibration.brierBaseline + 0.002;
    const deployable = !!best && economicEdge && calibrated;
    const importance = permutationImportance(res.deployed, res.test.X.slice(-3000), res.test.y.slice(-3000), keptNames).slice(0, 10);
    horizonsOut.push({ h, model: res.deployed, calibrate: res.calibrate, q10: res.q10, q90: res.q90, adj: res.conformalAdj, deployable, threshold: bestTh.th, costRet, residStd: std(resid) });
    const report = {
      horizon: h, deployed: res.deployed.name, deployable, statisticalEdge, economicEdge, calibrated,
      leaderboard: res.results.map((r) => ({ name: r.name, family: r.family, optimizer: r.optimizer, trials: r.trials, params: r.params, cvRmse: r.cvRmse, testRmse: r.testRmse, testMae: r.testMae, testDirAcc: r.testDirAcc, dirPValue: r.dirPValue, skillVsZero: r.skillVsZero, accepted: r.accepted, reason: r.reason })),
      ensemble: res.ensemble, calibration: res.calibration, quantiles: res.quantiles, split: res.split,
      backtest: { costRetPct: costRet * 100, threshold: bestTh.th, trades: bt.trades, netReturnPct: bt.netReturn * 100, avgNetPct: bt.avgNet * 100, winRate: bt.winRate, maxDrawdownPct: bt.maxDrawdown * 100, sharpeLike: bt.sharpeLike, grossReturnPct: gross.netReturn * 100, equity: cumul(bt.pnl) },
      importance,
    };
    horizonReports.push(report);
    await db.insert(modelVersions).values({ symbol, version, horizon: h, selected: res.deployed.name, metrics: { ...report, leaderboard: undefined } });
    logs.push(`  ${h}m · deployed ${res.deployed.name}; OOS skill ${(res.ensemble.skillVsZero * 100).toFixed(2)}%, dir acc ${(res.ensemble.testDirAcc * 100).toFixed(1)}% (p=${res.ensemble.dirPValue.toFixed(3)}), net after costs ${(bt.netReturn * 100).toFixed(2)}% over ${bt.trades} trades → statistical edge: ${statisticalEdge ? "YES" : "no"}, cost-adjusted edge: ${economicEdge ? "YES" : "no"} → ${deployable ? "DEPLOYABLE FOR PAPER TRADING" : "NO TRADE (no validated net-of-cost edge)"}`);
    await upd(`Validated ${h}m horizon`, 55 + (hi + 1) * 10);
  }

  // 8. Store profile + deploy models
  const deployed: Deployed = { symbol, product, scaler, keep, names: keptNames, ranges, trainFeatureSample: X.slice(-5000), horizons: horizonsOut, trainedAt: Date.now(), version };
  store.deployed.set(symbol, deployed);
  const profile = {
    symbol, tvSymbol, product, trainedAt: new Date().toISOString(), version, sources, dataQuality: dq, dataQualityPass: dqPass, history: histStats,
    regime: stats.regime, features: stats.features, diagnostics: diag, horizons: horizonReports, costRetPct: costRet * 100,
    forecast30s: "Unavailable — requires historical tick/L2 data which Delta's public REST API does not provide. Live data is being accumulated.",
    limitations: [
      "30 days of 1m candles cannot reconstruct historical order-book depth or individual trades.",
      "Signed-volume features use candle direction as a proxy; true CVD is only computed from live trades.",
      "30 days is an initial sample only — validate across additional regimes before relying on any edge.",
      "TradingView symbols are mapped to Delta Exchange perpetuals; venue prices can differ.",
    ],
  };
  await db.insert(instrumentProfiles).values({ symbol, tvSymbol, profile, modelVersion: version }).onConflictDoUpdate({ target: instrumentProfiles.symbol, set: { profile, tvSymbol, modelVersion: version, updatedAt: new Date() } });
  await db.update(loadingJobs).set({ status: "ready", stage: dqPass ? "Live analysis active" : "Live analysis active (degraded data quality)", progress: 100, log: [...logs, "Initialization checks complete. Live analysis activated."], stats, updatedAt: new Date() }).where(eq(loadingJobs.id, jobId));
}

const cumul = (p: Vec) => { let s = 0; return p.map((x) => +((s += x) * 100).toFixed(4)); };

// ---------------- Live analysis ----------------
export async function liveAnalysis(input: string) {
  const mapped = await D.mapTradingViewSymbol(input);
  const symbol = mapped.symbol, product = mapped.product;
  const t0 = Date.now();
  const end = Math.floor(Date.now() / 1000);
  const [candlesR, tickerR, bookR, tradesR] = await Promise.allSettled([
    D.getCandles(symbol, "1m", end - 900 * 60, end + 60), D.getTicker(symbol), D.getL2(symbol), D.getTrades(symbol),
  ]);
  const latencyMs = Date.now() - t0;
  const candles = candlesR.status === "fulfilled" ? [...candlesR.value].sort((a, b) => a.time - b.time) : [];
  const ticker = tickerR.status === "fulfilled" ? tickerR.value : null;
  const book = bookR.status === "fulfilled" ? bookR.value : null;
  const trades = tradesR.status === "fulfilled" ? tradesR.value : [];
  const lastCandleAge = candles.length ? Math.max(0, end - candles[candles.length - 1].time) : Infinity;
  const stale = lastCandleAge > 180;
  const status = {
    candles: candlesR.status === "fulfilled" ? "connected" : `error: ${String((candlesR as PromiseRejectedResult).reason)}`,
    ticker: ticker ? "connected" : "error", orderBook: book ? "connected" : "error", trades: trades.length ? "connected" : "error",
    latencyMs, lastCandleAgeSec: lastCandleAge, stale,
  };

  const prev = store.prevBook.get(symbol) ?? null;
  const liq = book ? analyseBook(book, product.contractValue, prev) : null;
  if (book) store.prevBook.set(symbol, book);
  const flow = analyseFlow(trades, product.contractValue);
  const hawkes = fitHawkes(trades.map((t) => t.ts / 1000).sort((a, b) => a - b));
  const vp = candles.length > 50 ? volumeProfile(candles.slice(-360)) : null;
  const pools = candles.length > 30 ? swingPools(candles.slice(-240)) : null;

  const dep = store.deployed.get(symbol);
  const profileRow = (await db.select().from(instrumentProfiles).where(eq(instrumentProfiles.symbol, symbol)))[0];
  let regime = null; let forecasts: unknown[] = []; let drift = null; let inRange = true; let outOfRange: string[] = [];
  const price = ticker?.close ?? candles[candles.length - 1]?.close ?? 0;

  if (candles.length > 250) {
    const lr = candles.slice(1).map((c, i) => Math.log(c.close / candles[i].close));
    const r5 = candles.filter((_, i) => i % 5 === 0).map((c) => c.close);
    const garch = fitGarch(r5.slice(1).map((v, i) => Math.log(v / r5[i])));
    const hmm = fitHMM(lr.slice(-500), 3, 12);
    regime = { ...classifyRegime(candles, { garchVol: garch.currentVol, uncondVol: garch.uncondVol, hmmState: hmm.current.name, flowImbalance: flow?.imbalance ?? null, bookImbalance: liq?.bands[1]?.imbalance ?? null }), hmm: hmm.states, garch: { currentVol5mPct: garch.currentVol * 100, persistence: garch.persistence } };
  }

  if (dep && candles.length > 120) {
    const { X } = buildFeatures(candles);
    const lastRaw = X[X.length - 1];
    const x = applyScaler(dep.scaler, lastRaw);
    const xs = dep.keep.map((j) => x[j]);
    outOfRange = dep.names.filter((_, k) => xs[k] < dep.ranges[k].lo || xs[k] > dep.ranges[k].hi);
    inRange = outOfRange.length <= 2;
    const recent = X.slice(-480).filter((r) => r.length).map((r) => { const s = applyScaler(dep.scaler, r); return dep.keep.map((j) => s[j]); });
    const psis = dep.names.map((nm, k) => ({ name: nm, psi: +psi(dep.trainFeatureSample.map((r) => r[k]), recent.map((r) => r[k])).toFixed(3) }));
    const recentResolved = await db.select().from(forecastLog).where(and(eq(forecastLog.symbol, symbol), eq(forecastLog.resolved, true))).orderBy(desc(forecastLog.id)).limit(200);
    const liveHits = recentResolved.filter((f) => f.realizedPrice != null && Math.sign(f.realizedPrice - f.price) === Math.sign(f.probUp - 0.5)).length;
    const liveBrier = recentResolved.length ? mean(recentResolved.map((f) => ((f.realizedPrice! > f.price ? 1 : 0) - f.probUp) ** 2)) : null;
    const liveCoverage = recentResolved.length ? mean(recentResolved.map((f) => (f.realizedPrice! >= f.lower && f.realizedPrice! <= f.upper ? 1 : 0))) : null;
    const maxPsi = Math.max(...psis.map((p) => p.psi));
    drift = { featurePsi: psis.sort((a, b) => b.psi - a.psi).slice(0, 6), maxPsi, driftDetected: maxPsi > 0.5 || (liveCoverage != null && recentResolved.length > 40 && liveCoverage < 0.6), live: { resolved: recentResolved.length, directionalHitRate: recentResolved.length ? liveHits / recentResolved.length : null, brier: liveBrier, intervalCoverage: liveCoverage }, recommendation: maxPsi > 0.5 ? "Feature distribution shift — re-run System Loading to retrain/recalibrate." : "Stable" };

    forecasts = dep.horizons.map((H) => {
      const mu = H.model.predict(xs);
      const prob = H.calibrate(mu);
      const lo = H.q10.predict(xs) - H.adj, hi = H.q90.predict(xs) + H.adj;
      const sdev = (hi - lo) / 2.563;
      const tradeable = H.deployable && Math.abs(mu) > H.threshold * H.costRet && inRange && !stale;
      return {
        horizonMin: H.h, model: H.model.name, probUp: prob, probDown: 1 - prob, expectedRetPct: mu * 100, expectedPrice: price * Math.exp(mu),
        lowerPct: lo * 100, upperPct: hi * 100, lowerPrice: price * Math.exp(lo), upperPrice: price * Math.exp(hi), expectedVolPct: sdev * 100,
        uncertainty: Math.abs(mu) / (sdev || 1e-9) < 0.1 ? "High" : Math.abs(mu) / sdev < 0.3 ? "Moderate" : "Low",
        scenarios: [
          { name: "Bear (10th pct)", price: price * Math.exp(lo), prob: 0.1 },
          { name: "Base (expected)", price: price * Math.exp(mu), prob: null },
          { name: "Bull (90th pct)", price: price * Math.exp(hi), prob: 0.1 },
        ],
        liquidityTarget: mu > 0 ? liq?.upsideLiquidity[0]?.price ?? pools?.above[0]?.price ?? null : liq?.downsideLiquidity[0]?.price ?? pools?.below[0]?.price ?? null,
        deployable: H.deployable, costRetPct: H.costRet * 100, exceedsCost: Math.abs(mu) > H.threshold * H.costRet, tradeable,
      };
    });

    // Live prediction tracking (throttled: once per minute)
    const last = store.lastLog.get(symbol) ?? 0;
    if (Date.now() - last > 60_000 && !stale && price > 0) {
      store.lastLog.set(symbol, Date.now());
      const rows = (forecasts as { horizonMin: number; probUp: number; expectedRetPct: number; lowerPrice: number; upperPrice: number }[]).map((f) => ({ symbol, horizonMin: f.horizonMin, price, probUp: f.probUp, expectedRet: f.expectedRetPct / 100, lower: f.lowerPrice, upper: f.upperPrice, dueAt: new Date(Date.now() + f.horizonMin * 60_000) }));
      await db.insert(forecastLog).values(rows);
    }
    const due = await db.select().from(forecastLog).where(and(eq(forecastLog.symbol, symbol), eq(forecastLog.resolved, false), lte(forecastLog.dueAt, new Date()))).limit(100);
    for (const f of due) {
      const target = Math.floor(f.dueAt.getTime() / 1000 / 60) * 60;
      const c = candles.find((k) => k.time === target) ?? candles.find((k) => k.time > target);
      if (c) await db.update(forecastLog).set({ resolved: true, realizedPrice: c.close }).where(eq(forecastLog.id, f.id));
    }
  }

  // Accumulate L2 snapshot summaries (throttled 30s)
  if (liq && Date.now() - (store.lastSnap.get(symbol) ?? 0) > 30_000) {
    store.lastSnap.set(symbol, Date.now());
    await db.insert(l2Snapshots).values({ symbol, mid: liq.mid, spread: liq.spread, bidDepth: liq.totalBidUsd, askDepth: liq.totalAskUsd, imbalance: liq.imbalance, levels: { bids: liq.ladder.bids.slice(0, 25), asks: liq.ladder.asks.slice(0, 25) } });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { impactFn, ...liqOut } = liq ?? ({ impactFn: null } as unknown as NonNullable<typeof liq>);
  return {
    symbol, tvSymbol: mapped.tvSymbol, mappingNote: mapped.note, product, price, ticker, status,
    modelLoaded: !!dep, profileExists: !!profileRow, profileVersion: profileRow?.modelVersion ?? null,
    dataQualityPass: (profileRow?.profile as { dataQualityPass?: boolean } | undefined)?.dataQualityPass ?? false,
    candles: candles.slice(-400), liquidity: liq ? liqOut : null, flow, hawkes, volumeProfile: vp, pools, regime, forecasts, drift, inRange, outOfRange,
    forecast30s: "Unavailable — no validated tick-level model (historical trades/L2 not offered by public API).",
    generatedAt: new Date().toISOString(),
  };
}

/** Slippage function from current book for the risk engine. */
export async function currentSlippageFn(symbol: string, contractValue: number) {
  const book = store.prevBook.get(symbol) ?? (await D.getL2(symbol).catch(() => null));
  const a = book ? analyseBook(book, contractValue) : null;
  return a ? a.impactFn : undefined;
}
