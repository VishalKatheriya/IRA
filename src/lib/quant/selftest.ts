import { rng, mean } from "./linalg";
import * as M from "./models";
import { walkForwardSplits, bayesOpt, nnlsWeights, costAwareBacktest, ece } from "./automl";
import { fitGarch, fitHMM } from "./regime";
import { analyseBook } from "./microstructure";
import { evaluateTrade } from "./risk";
import { buildFeatures, forwardReturns } from "./features";
import { applyBar, buildJournal, decideSide, levels, type Position } from "@/lib/bot/logic";

type T = { name: string; pass: boolean; detail: string };

function gauss(r: () => number) { const u = Math.max(r(), 1e-12), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

export function runSelfTests(): { passed: number; total: number; tests: T[] } {
  const tests: T[] = [];
  const t = (name: string, pass: boolean, detail: string) => tests.push({ name, pass, detail });
  const r = rng(123);

  // OLS recovers known coefficients
  const X = Array.from({ length: 2000 }, () => [gauss(r), gauss(r), gauss(r)]);
  const y = X.map((x) => 0.5 + 2 * x[0] - 1 * x[1] + 0 * x[2] + 0.1 * gauss(r));
  const ols = M.ridge(X, y, 0);
  t("OLS recovers β=[0.5,2,-1,0]", Math.abs(ols.coef![1] - 2) < 0.02 && Math.abs(ols.coef![2] + 1) < 0.02 && Math.abs(ols.coef![0] - 0.5) < 0.02, ols.coef!.map((c) => c.toFixed(3)).join(", "));
  const rd = M.ridge(X, y, 1);
  t("Ridge shrinks coefficients", Math.abs(rd.coef![1]) < Math.abs(ols.coef![1]), `β1 ${rd.coef![1].toFixed(3)} < ${ols.coef![1].toFixed(3)}`);
  const ls = M.elasticNet(X, y, 0.05, 1);
  t("Lasso zeroes irrelevant feature", Math.abs(ls.coef![3]) < 1e-3, `β3=${ls.coef![3].toExponential(2)}`);
  // Huber robust to outliers
  const yo = y.map((v, i) => (i % 50 === 0 ? v + 50 : v));
  const hb = M.huber(X, yo, 1.345), ol2 = M.ridge(X, yo, 0);
  t("Huber robust to 2% gross outliers", Math.abs(hb.coef![0] - 0.5) < Math.abs(ol2.coef![0] - 0.5), `intercept huber ${hb.coef![0].toFixed(3)} vs OLS ${ol2.coef![0].toFixed(3)}`);
  // Quantile regression coverage
  const q9 = M.quantileReg(X, y, 0.9);
  const cov = mean(y.map((v, i) => (v <= q9.predict(X[i]) ? 1 : 0)));
  t("Quantile(0.9) in-sample coverage ≈ 90%", Math.abs(cov - 0.9) < 0.03, `${(cov * 100).toFixed(1)}%`);
  // Logistic + isotonic
  const yb = X.map((x) => (r() < 1 / (1 + Math.exp(-2 * x[0])) ? 1 : 0));
  const lg = M.logistic(X, yb, 1e-4);
  t("Logistic recovers slope ≈ 2", Math.abs(lg.coef[1] - 2) < 0.3, `w1=${lg.coef[1].toFixed(2)}`);
  const iso = M.isotonicCalibrator(X.map((x) => x[0]), yb);
  const mono = [-2, -1, 0, 1, 2].map(iso).every((v, i, a) => i === 0 || v >= a[i - 1]);
  t("Isotonic calibrator is monotone", mono, [-2, -1, 0, 1, 2].map((s) => iso(s).toFixed(2)).join(" "));
  const isoConst = M.isotonicCalibrator(X.map(() => 0), yb);
  t("Isotonic on constant score = base rate", Math.abs(isoConst(0) - mean(yb)) < 0.01, `${isoConst(0).toFixed(3)} vs ${mean(yb).toFixed(3)}`);
  t("ECE of perfect calibration ≈ 0", ece([0, 1, 0, 1], [0, 1, 0, 1]) < 1e-9, "ok");
  // GBM fits nonlinear function
  const Xn = Array.from({ length: 3000 }, () => [r() * 4 - 2, r() * 4 - 2]);
  const yn = Xn.map((x) => Math.sin(2 * x[0]) + (x[1] > 0 ? 1 : 0));
  const gb = M.gradientBoosting(Xn, yn, { trees: 60, depth: 3, lr: 0.2, minLeaf: 20, subsample: 0.8 });
  const lin = M.ridge(Xn, yn, 0);
  const mse = (m: M.Model) => mean(yn.map((v, i) => (v - m.predict(Xn[i])) ** 2));
  t("Gradient boosting beats linear on nonlinear target", mse(gb) < mse(lin) * 0.5, `GBM ${mse(gb).toFixed(3)} vs linear ${mse(lin).toFixed(3)}`);
  // Walk-forward purge
  const sp = walkForwardSplits(1000, 4, 15);
  t("Walk-forward splits are purged & time-ordered", sp.every((s) => s.train[1] <= s.test[0] - 15 && s.test[0] < s.test[1]), JSON.stringify(sp.map((s) => [s.train[1], s.test[0]])));
  // Bayesian optimisation finds minimum of quadratic
  const bo = bayesOpt((u) => (u[0] - 0.3) ** 2, 1, 4, 10, 3);
  t("Bayesian optimisation finds argmin≈0.3", Math.abs(bo.best[0] - 0.3) < 0.08, `u*=${bo.best[0].toFixed(3)}`);
  const w = nnlsWeights(Array.from({ length: 500 }, () => { const a = gauss(r); return [a, gauss(r)]; }).map((p) => p), Array.from({ length: 500 }, () => 0));
  t("NNLS weights non-negative and sum to 1", w.every((v) => v >= 0) && Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-9, w.map((v) => v.toFixed(2)).join(","));
  // GARCH parameter recovery
  let h = 1e-4; const rr: number[] = [];
  for (let i = 0; i < 6000; i++) { const e = Math.sqrt(h) * gauss(r); rr.push(e); h = 1e-4 * (1 - 0.1 - 0.85) + 0.1 * e * e + 0.85 * h; }
  const g = fitGarch(rr);
  t("GARCH(1,1) recovers α≈0.10, β≈0.85", Math.abs(g.alpha - 0.1) < 0.05 && Math.abs(g.beta - 0.85) < 0.08, `α=${g.alpha.toFixed(3)} β=${g.beta.toFixed(3)}`);
  // HMM separates vol regimes
  const hr = [...Array.from({ length: 800 }, () => 0.001 * gauss(r)), ...Array.from({ length: 800 }, () => 0.006 * gauss(r))];
  const hm = fitHMM(hr, 3, 20);
  t("HMM identifies turbulent final state", hm.current.name === "Turbulent" || hm.current.vol > 0.004, `${hm.current.name} σ=${hm.current.vol.toFixed(4)}`);
  // Book impact
  const book = { buy: [{ price: 99, size: 10 }, { price: 98, size: 10 }], sell: [{ price: 101, size: 10 }, { price: 102, size: 10 }], ts: 0 };
  const a = analyseBook(book, 1)!;
  const imp = a.impactFn(1515, "buy");
  t("Walk-the-book impact (1515 USD → avg 101.33)", imp.avgPrice != null && Math.abs(imp.avgPrice - 101.3378) < 0.01, `avg=${imp.avgPrice?.toFixed(4)} slip=${imp.slippagePct?.toFixed(3)}%`);
  t("Insufficient liquidity detected", a.impactFn(1e6, "buy").insufficient, "ok");
  // Risk engine
  const rk = evaluateTrade({ side: "long", equity: 10000, riskPct: 1, maxCapitalPct: 100, leverage: 10, entry: 100, stop: 99, target1: 103, target2: 105, contractValue: 1, takerFee: 0, maintenanceMarginPct: 0.5, fundingRate: 0, holdHours: 0, expectedVolPct: 1, forecast: { probUp: 0.6, expectedRetPct: 0.5, lowerPct: -1, upperPct: 2, deployable: true, inRange: true }, dataQualityOk: true, minRR: 1.5, maxSlippagePct: 1 });
  t("Risk sizing: 1% of 10k with $1 stop → 100 units", rk.contracts === 100 && Math.abs(rk.lossAtStop - 100) < 1e-6, `contracts=${rk.contracts} loss=${rk.lossAtStop}`);
  t("Isolated liquidation price (10×, 0.5% MM) = 90.5", Math.abs(rk.liquidationPrice - 90.5) < 1e-9, `${rk.liquidationPrice}`);
  t("Trade permitted when all gates pass", rk.decision !== "NO TRADE", rk.reasons.join("; ") || "no blocking reasons");
  const rk2 = evaluateTrade({ ...{ side: "long" as const, equity: 10000, riskPct: 1, maxCapitalPct: 100, leverage: 100, entry: 100, stop: 98, target1: 101, target2: 105, contractValue: 1, takerFee: 0.0005, maintenanceMarginPct: 0.5, fundingRate: 0, holdHours: 0, expectedVolPct: 1, forecast: null, dataQualityOk: true, minRR: 1.5, maxSlippagePct: 1 } });
  t("NO TRADE when liquidation precedes stop / poor R:R", rk2.decision === "NO TRADE" && rk2.reasons.length >= 2, rk2.reasons.join("; "));
  // Cost-aware backtest
  const bt = costAwareBacktest([0.01, -0.01, 0.01], [1, -1, 1], 0.001, 1, 1);
  t("Cost-aware backtest nets out fees", Math.abs(bt.netReturn - 0.027) < 1e-12 && bt.trades === 3, `net=${bt.netReturn}`);
  // Feature causality: features at i unaffected by future candles
  const cs = Array.from({ length: 200 }, (_, i) => ({ time: i * 60, open: 100 + Math.sin(i / 5), high: 101 + Math.sin(i / 5), low: 99 + Math.sin(i / 5), close: 100 + Math.sin((i + 1) / 5), volume: 10 + (i % 7) }));
  const f1 = buildFeatures(cs).X[150], f2 = buildFeatures(cs.slice(0, 151)).X[150];
  t("Features are causal (no look-ahead)", f1.every((v, i) => Math.abs(v - f2[i]) < 1e-12), "identical with truncated future");
  const fr = forwardReturns(cs, 5);
  t("Labels are NaN where horizon exceeds data", Number.isNaN(fr[197]) && Number.isFinite(fr[100]), "ok");

  // Auto paper bot rules
  const pos = (): Position => ({ side: "long", entry: 100, stop: 99, tp1: 101.5, tp2: 102.5, qty: 10, openQty: 10, tp1Hit: false, grossPnl: 0, fees: 0, feeRate: 0, openedAtMs: 0, maxHoldMin: 120 });
  const both = applyBar(pos(), { time: 60, open: 100, high: 103, low: 98, close: 100 });
  t("Bot: stop assumed first when bar hits both", both?.exitReason === "Stop-loss" && both.netPnl < 0, `net=${both?.netPnl.toFixed(3)}`);
  const p2 = pos(); applyBar(p2, { time: 60, open: 100, high: 101.6, low: 99.5, close: 101.5 });
  t("Bot: TP1 books half and moves stop to break-even", p2.tp1Hit && p2.openQty === 5 && p2.stop === 100 && p2.grossPnl === 7.5, `open=${p2.openQty} stop=${p2.stop}`);
  const t2 = applyBar(p2, { time: 120, open: 101.5, high: 102.6, low: 101, close: 102.5 });
  t("Bot: TP2 closes the rest", t2?.exitReason === "Target 2" && Math.abs(t2.netPnl - 20) < 1e-9, `net=${t2?.netPnl}`);
  t("Bot: time exit after max hold", applyBar(pos(), { time: 7200, open: 100.2, high: 100.3, low: 100.1, close: 100.2 })?.exitReason === "Time exit", "ok");
  const lv = levels("short", 100, 0.5, 0.001);
  t("Bot: short SL above entry, TPs below", lv.stop > 100 && lv.tp1 < 100 && lv.tp2 < lv.tp1, `${lv.stop.toFixed(2)} ${lv.tp1.toFixed(2)} ${lv.tp2.toFixed(2)}`);
  t("Bot: strict book waits without validated edge", decideSide("strict", [{ probUp: 0.7, tradeable: false }], null, "Bullish", 0.5) === null, "ok");
  const day = Date.parse("2026-01-01T10:00:00Z");
  const jt = (net: number, at: number) => ({ netPnl: net, grossPnl: net, fees: 0, status: "closed", exitReason: "Stop-loss", closedAtMs: at, riskUsd: 10 });
  const j = buildJournal([jt(10, day), jt(-4, day + 86_400_000)], 1000, day, day + 86_400_000);
  t("Bot: daily journal carries balance forward", j.length === 2 && j[0].endEquity === 1010 && j[1].endEquity === 1006, j.map((d) => d.endEquity).join(" → "));

  return { passed: tests.filter((x) => x.pass).length, total: tests.length, tests };
}
