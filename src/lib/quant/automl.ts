import { Mat, Vec, mean, std, quantile, rng, solve, normCdf, corr, clamp } from "./linalg";
import * as M from "./models";
import type { Model } from "./models";

// ---------------- Metrics ----------------
export const rmse = (y: Vec, p: Vec) => Math.sqrt(mean(y.map((v, i) => (v - p[i]) ** 2)));
export const mae = (y: Vec, p: Vec) => mean(y.map((v, i) => Math.abs(v - p[i])));
export const dirAcc = (y: Vec, p: Vec) => { let h = 0, n = 0; y.forEach((v, i) => { if (v !== 0 && p[i] !== 0) { n++; if (Math.sign(v) === Math.sign(p[i])) h++; } }); return n ? h / n : 0.5; };
export const pinball = (y: Vec, q: Vec, tau: number) => mean(y.map((v, i) => { const e = v - q[i]; return Math.max(tau * e, (tau - 1) * e); }));
export const brier = (o: Vec, p: Vec) => mean(o.map((v, i) => (v - p[i]) ** 2));
export function ece(o: Vec, p: Vec, bins = 10) {
  let e = 0;
  for (let b = 0; b < bins; b++) {
    const idx = p.map((v, i) => i).filter((i) => p[i] >= b / bins && (p[i] < (b + 1) / bins || (b === bins - 1 && p[i] <= 1)));
    if (!idx.length) continue;
    e += (idx.length / p.length) * Math.abs(mean(idx.map((i) => p[i])) - mean(idx.map((i) => o[i])));
  }
  return e;
}
export function reliability(o: Vec, p: Vec, bins = 8) {
  const out: { bin: number; predicted: number; observed: number; n: number }[] = [];
  for (let b = 0; b < bins; b++) {
    const idx = p.map((v, i) => i).filter((i) => p[i] >= b / bins && p[i] < (b + 1) / bins + (b === bins - 1 ? 1e-9 : 0));
    if (idx.length >= 5) out.push({ bin: b, predicted: +mean(idx.map((i) => p[i])).toFixed(3), observed: +mean(idx.map((i) => o[i])).toFixed(3), n: idx.length });
  }
  return out;
}
/** One-sided binomial test p-value that hit rate > 0.5 (normal approximation). */
export const binomP = (acc: number, n: number) => (n < 10 ? 1 : 1 - normCdf((acc - 0.5) / Math.sqrt(0.25 / n)));
export function maxDrawdown(pnl: Vec) { let eq = 0, peak = 0, dd = 0; for (const x of pnl) { eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); } return dd; }

/** Non-overlapping cost-aware strategy simulation on time-ordered predictions. */
export function costAwareBacktest(y: Vec, mu: Vec, cost: number, threshold: number, h: number) {
  const pnl: number[] = [];
  for (let i = 0; i < y.length; i += 1) {
    if (Math.abs(mu[i]) > threshold * cost) { pnl.push(Math.sign(mu[i]) * y[i] - cost); i += h - 1; }
  }
  const wins = pnl.filter((x) => x > 0).length;
  return { trades: pnl.length, netReturn: pnl.reduce((a, b) => a + b, 0), avgNet: pnl.length ? mean(pnl) : 0, winRate: pnl.length ? wins / pnl.length : 0, maxDrawdown: maxDrawdown(pnl), sharpeLike: pnl.length > 2 ? (mean(pnl) / (std(pnl) || 1e-9)) * Math.sqrt(pnl.length) : 0, pnl };
}

// ---------------- Purged walk-forward splits ----------------
export function walkForwardSplits(n: number, folds: number, purge: number, minTrain = 0.4) {
  const out: { train: [number, number]; test: [number, number] }[] = [];
  const start = Math.floor(n * minTrain);
  const step = Math.floor((n - start) / folds);
  for (let f = 0; f < folds; f++) {
    const ts = start + f * step, te = f === folds - 1 ? n : ts + step;
    out.push({ train: [0, Math.max(10, ts - purge)], test: [ts, te] });
  }
  return out;
}

// ---------------- Bayesian Optimisation (GP + Expected Improvement) ----------------
export function bayesOpt(objective: (u: Vec) => number, dim: number, nInit: number, nIter: number, seed = 1) {
  const rand = rng(seed);
  const U: Vec[] = [], Y: number[] = [];
  const evalAt = (u: Vec) => { const v = objective(u); U.push(u); Y.push(Number.isFinite(v) ? v : 1e9); };
  for (let i = 0; i < nInit; i++) evalAt(Array.from({ length: dim }, () => rand()));
  const ls = 0.25;
  const k = (a: Vec, b: Vec) => Math.exp(-a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / (2 * ls * ls));
  for (let it = 0; it < nIter; it++) {
    const ym = mean(Y), ys = std(Y) || 1;
    const yn = Y.map((v) => (v - ym) / ys);
    const K = U.map((a) => U.map((b) => k(a, b)));
    K.forEach((r, i) => (r[i] += 1e-4));
    const alpha = solve(K, yn);
    const best = Math.min(...yn);
    let bestU = U[0], bestEI = -1;
    for (let c = 0; c < 256; c++) {
      const u = Array.from({ length: dim }, () => rand());
      const ks = U.map((a) => k(a, u));
      const m = ks.reduce((s, v, i) => s + v * alpha[i], 0);
      const v = solve(K, ks);
      const s2 = Math.max(1e-9, 1 - ks.reduce((s, x, i) => s + x * v[i], 0));
      const s = Math.sqrt(s2), z = (best - m) / s;
      const pdf = Math.exp(-0.5 * z * z) / 2.5066;
      const ei = (best - m) * normCdf(z) + s * pdf;
      if (ei > bestEI) { bestEI = ei; bestU = u; }
    }
    evalAt(bestU);
  }
  const bi = Y.indexOf(Math.min(...Y));
  return { best: U[bi], bestScore: Y[bi], trials: U.map((u, i) => ({ u, score: Y[i] })) };
}

// ---------------- Non-negative ensemble weight optimisation ----------------
export function nnlsWeights(P: Mat, y: Vec, iters = 400): Vec {
  // P: rows = samples, cols = models. Projected gradient on simplex-ish (w>=0, then normalised).
  const m = P[0].length;
  let w = new Array(m).fill(1 / m);
  const L = mean(P.map((r) => r.reduce((s, v) => s + v * v, 0))) || 1e-12;
  for (let it = 0; it < iters; it++) {
    const g = new Array(m).fill(0);
    for (let i = 0; i < P.length; i++) { const e = P[i].reduce((s, v, j) => s + v * w[j], 0) - y[i]; for (let j = 0; j < m; j++) g[j] += (e * P[i][j]) / P.length; }
    w = w.map((v, j) => Math.max(0, v - (g[j] / L) * 0.9));
  }
  const s = w.reduce((a, b) => a + b, 0);
  return s > 0 ? w.map((v) => v / s) : new Array(m).fill(1 / m);
}

// ---------------- Candidate generation + HPO ----------------
export interface CandidateResult {
  name: string; family: string; params: Record<string, number>; optimizer: string;
  cvRmse: number; testRmse: number; testMae: number; testDirAcc: number; dirPValue: number; skillVsZero: number;
  accepted: boolean; reason: string; model: Model; trials: number;
}

const toLambda = (u: number) => 10 ** (-6 + u * 5); // 1e-6 .. 1e-1

export function trainCandidates(X: Mat, y: Vec, h: number, log: (s: string) => void) {
  const n = X.length;
  const nDev = Math.floor(n * 0.7), nCal = Math.floor(n * 0.15);
  const dev = { X: X.slice(0, nDev - h), y: y.slice(0, nDev - h) }; // purge h bars before calibration
  const cal = { X: X.slice(nDev, nDev + nCal - h), y: y.slice(nDev, nDev + nCal - h) };
  const test = { X: X.slice(nDev + nCal), y: y.slice(nDev + nCal) };
  const hpo = { X: dev.X.slice(-Math.min(dev.X.length, 14000)), y: dev.y.slice(-Math.min(dev.y.length, 14000)) };
  const splits = walkForwardSplits(hpo.X.length, 3, h);
  const cv = (fit: (X: Mat, y: Vec) => Model) => mean(splits.map((s) => {
    const m = fit(hpo.X.slice(...s.train), hpo.y.slice(...s.train));
    const Xt = hpo.X.slice(...s.test), yt = hpo.y.slice(...s.test);
    return rmse(yt, Xt.map((x) => m.predict(x)));
  }));
  const zeroTest = rmse(test.y, test.y.map(() => 0));
  const results: CandidateResult[] = [];
  const finish = (model: Model, cvRmse: number, optimizer: string, trials: number) => {
    const p = test.X.map((x) => model.predict(x));
    const r = rmse(test.y, p), acc = dirAcc(test.y, p), pv = binomP(acc, test.y.length);
    const skill = 1 - r / zeroTest;
    const overfit = Number.isFinite(cvRmse) && r > cvRmse * 1.5;
    const accepted = model.family !== "baseline" && skill > -0.002 && !overfit;
    const reason = model.family === "baseline" ? "Reference baseline" : overfit ? "Rejected: OOS error ≫ CV error (overfit)" : skill <= -0.002 ? "Rejected: worse than random-walk baseline out-of-sample" : pv < 0.05 ? "Accepted: beats baseline, significant direction" : "Accepted: beats baseline (direction not significant)";
    results.push({ name: model.name, family: model.family, params: model.params, optimizer, cvRmse, testRmse: r, testMae: mae(test.y, p), testDirAcc: acc, dirPValue: pv, skillVsZero: skill, accepted, reason, model, trials });
  };

  finish(M.zeroBaseline(), cv(() => M.zeroBaseline()), "none", 1);
  finish(M.meanBaseline(dev.y), cv((_, yy) => M.meanBaseline(yy)), "none", 1);
  log("OLS fitted");
  finish(M.ridge(dev.X, dev.y, 0), cv((a, b) => M.ridge(a, b, 0)), "closed-form", 1);

  const bR = bayesOpt((u) => cv((a, b) => M.ridge(a, b, toLambda(u[0]))), 1, 4, 6, 11);
  finish(M.ridge(dev.X, dev.y, toLambda(bR.best[0])), bR.bestScore, "Bayesian Opt (GP-EI)", bR.trials.length);
  log(`Ridge: Bayesian optimisation ${bR.trials.length} trials`);

  const bE = bayesOpt((u) => cv((a, b) => M.elasticNet(a, b, 10 ** (-7 + u[0] * 4) * std(b), 0.1 + 0.9 * u[1], 30)), 2, 4, 4, 12);
  const enL = 10 ** (-7 + bE.best[0] * 4) * std(dev.y), enA = 0.1 + 0.9 * bE.best[1];
  finish(M.elasticNet(dev.X, dev.y, enL, enA), bE.bestScore, "Bayesian Opt (GP-EI)", bE.trials.length);
  finish(M.elasticNet(dev.X, dev.y, enL, 1), cv((a, b) => M.elasticNet(a, b, enL, 1, 30)), "regularisation path (from EN)", 1);
  log(`Elastic Net / Lasso: ${bE.trials.length} trials`);

  // Grid search for Huber delta
  let hb = { d: 1.345, s: Infinity };
  for (const d of [1.0, 1.345, 2.0]) { const s = cv((a, b) => M.huber(a, b, d, 1e-4, 6)); if (s < hb.s) hb = { d, s }; }
  finish(M.huber(dev.X, dev.y, hb.d), hb.s, "Grid search", 3);
  log("Huber: grid search complete");

  // Bayesian ridge
  finish(M.bayesianRidge(dev.X, dev.y, 1), cv((a, b) => M.bayesianRidge(a, b, 1)), "evidence approx.", 1);

  // Nonlinear: polynomial and spline on top-|corr| features (selected on dev only)
  const topIdx = Array.from({ length: X[0].length }, (_, j) => j).map((j) => ({ j, c: Math.abs(corr(dev.X.map((r) => r[j]), dev.y)) })).sort((a, b) => b.c - a.c).slice(0, 5).map((o) => o.j);
  const bP = bayesOpt((u) => cv((a, b) => M.polynomialRidge(a, b, toLambda(u[0]), topIdx)), 1, 3, 3, 13);
  finish(M.polynomialRidge(dev.X, dev.y, toLambda(bP.best[0]), topIdx), bP.bestScore, "Bayesian Opt (GP-EI)", bP.trials.length);
  finish(M.splineGAM(dev.X, dev.y, toLambda(bP.best[0]), topIdx), cv((a, b) => M.splineGAM(a, b, toLambda(bP.best[0]), topIdx)), "shared λ", 1);
  log("Polynomial & spline regression fitted");

  // GBM: random search + successive halving
  const rand = rng(5);
  let configs = Array.from({ length: 8 }, () => ({ trees: 20, depth: 2 + Math.floor(rand() * 2), lr: 0.03 + rand() * 0.12, minLeaf: 50 + Math.floor(rand() * 200), subsample: 0.5 }));
  const sub = (k: number) => ({ X: hpo.X.slice(-k), y: hpo.y.slice(-k) });
  let budget = 3000;
  let scored: { c: (typeof configs)[0]; s: number }[] = [];
  while (configs.length > 1) {
    const d = sub(budget);
    const sp = walkForwardSplits(d.X.length, 2, h);
    scored = configs.map((c) => ({ c, s: mean(sp.map((s) => { const m = M.gradientBoosting(d.X.slice(...s.train), d.y.slice(...s.train), c); const Xt = d.X.slice(...s.test); return rmse(d.y.slice(...s.test), Xt.map((x) => m.predict(x))); })) })).sort((a, b) => a.s - b.s);
    configs = scored.slice(0, Math.ceil(configs.length / 2)).map((o) => ({ ...o.c, trees: o.c.trees + 15 }));
    budget = Math.min(hpo.X.length, budget * 2);
  }
  const gbc = configs[0];
  const gbTrain = { X: dev.X.slice(-10000), y: dev.y.slice(-10000) };
  finish(M.gradientBoosting(gbTrain.X, gbTrain.y, gbc), scored[0]?.s ?? NaN, "Random search + Successive Halving", 8);
  log("Gradient boosting: successive halving complete");

  const sgd = M.onlineSGD(dev.X, dev.y, 0.002, 1e-4);
  finish(sgd, cv((a, b) => M.onlineSGD(a, b, 0.002, 1e-4)), "fixed schedule", 1);
  log("Online SGD fitted");

  // ---- Ensemble: NNLS weights fitted on calibration window over accepted models ----
  const acc = results.filter((r) => r.accepted);
  let ensemble: Model;
  let weights: { name: string; w: number }[] = [];
  if (acc.length) {
    const P = cal.X.map((x) => acc.map((r) => r.model.predict(x)));
    const w = nnlsWeights(P, cal.y);
    weights = acc.map((r, i) => ({ name: r.name, w: +w[i].toFixed(4) })).filter((o) => o.w > 0);
    ensemble = { name: "Ensemble (NNLS-weighted)", family: "probabilistic", params: { members: weights.length }, predict: (x) => acc.reduce((s, r, i) => s + w[i] * r.model.predict(x), 0) };
  } else ensemble = M.zeroBaseline();
  const ensTestP = test.X.map((x) => ensemble.predict(x));
  const ensRes = { testRmse: rmse(test.y, ensTestP), testDirAcc: dirAcc(test.y, ensTestP), skillVsZero: 1 - rmse(test.y, ensTestP) / zeroTest, dirPValue: binomP(dirAcc(test.y, ensTestP), test.y.length) };

  // Best single (by test RMSE among accepted) vs ensemble -> pick by calibration-window RMSE to avoid test snooping
  const calR = (m: Model) => rmse(cal.y, cal.X.map((x) => m.predict(x)));
  const bestSingle = acc.length ? acc.reduce((a, b) => (calR(b.model) < calR(a.model) ? b : a)) : null;
  const deployed = bestSingle && calR(bestSingle.model) < calR(ensemble) ? bestSingle.model : ensemble;

  // ---- Direction probability calibration (isotonic on cal window, evaluated on test) ----
  const calScores = cal.X.map((x) => deployed.predict(x));
  const calOut = cal.y.map((v) => (v > 0 ? 1 : 0));
  const calibrate = M.isotonicCalibrator(calScores, calOut);
  const testProb = test.X.map((x) => calibrate(deployed.predict(x)));
  const testOut = test.y.map((v) => (v > 0 ? 1 : 0));
  const baseRate = mean(calOut);
  const calibration = { brier: brier(testOut, testProb), brierBaseline: brier(testOut, testOut.map(() => baseRate)), ece: ece(testOut, testProb), reliability: reliability(testOut, testProb) };

  // ---- Quantile intervals: linear quantile regression + split-conformal adjustment ----
  const q10 = M.quantileReg(dev.X.slice(-12000), dev.y.slice(-12000), 0.1, 15);
  const q90 = M.quantileReg(dev.X.slice(-12000), dev.y.slice(-12000), 0.9, 15);
  const scoresC = cal.X.map((x, i) => Math.max(q10.predict(x) - cal.y[i], cal.y[i] - q90.predict(x)));
  const adj = quantile(scoresC, 0.8);
  const lo = test.X.map((x) => q10.predict(x) - adj), hi = test.X.map((x) => q90.predict(x) + adj);
  const coverage = mean(test.y.map((v, i) => (v >= lo[i] && v <= hi[i] ? 1 : 0)));
  const quantiles = { nominal: 0.8, coverage, pinball10: pinball(test.y, lo, 0.1), pinball90: pinball(test.y, hi, 0.9), conformalAdj: adj };

  return { results, ensemble: { weights, ...ensRes }, deployed, calibrate, q10, q90, conformalAdj: adj, calibration, quantiles, split: { dev: dev.X.length, cal: cal.X.length, test: test.X.length }, test, zeroTest };
}

/** Recursive feature elimination using standardized ridge coefficients + walk-forward CV. */
export function recursiveFeatureElimination(X: Mat, y: Vec, names: string[], h: number) {
  let keep = names.map((_, j) => j);
  const sub = { X: X.slice(-12000), y: y.slice(-12000) };
  const sp = walkForwardSplits(sub.X.length, 3, h);
  const score = (idx: number[]) => mean(sp.map((s) => { const Xa = sub.X.slice(...s.train).map((r) => idx.map((j) => r[j])); const m = M.ridge(Xa, sub.y.slice(...s.train), 1e-4); const Xt = sub.X.slice(...s.test).map((r) => idx.map((j) => r[j])); return rmse(sub.y.slice(...s.test), Xt.map((x) => m.predict(x))); }));
  let best = score(keep);
  const path: { k: number; cv: number }[] = [{ k: keep.length, cv: best }];
  while (keep.length > 8) {
    const m = M.ridge(sub.X.map((r) => keep.map((j) => r[j])), sub.y, 1e-4);
    const mag = keep.map((j, i) => ({ j, a: Math.abs(m.coef![i + 1]) })).sort((a, b) => a.a - b.a);
    const cand = keep.filter((j) => !mag.slice(0, 2).some((o) => o.j === j));
    const s = score(cand);
    path.push({ k: cand.length, cv: s });
    if (s <= best * 1.0005) { keep = cand; best = Math.min(best, s); } else break;
  }
  return { keep, path };
}

/** OLS coefficient t-statistics and residual diagnostics. */
export function olsDiagnostics(X: Mat, y: Vec, names: string[]) {
  const m = M.ridge(X, y, 0);
  const res = y.map((v, i) => v - m.predict(X[i]));
  const n = X.length, p = X[0].length + 1;
  const s2 = res.reduce((s, e) => s + e * e, 0) / Math.max(1, n - p);
  const { XtX } = (() => { const A = Array.from({ length: p }, () => new Array(p).fill(0)); for (const r of X) { const phi = [1, ...r]; for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) A[a][b] += phi[a] * phi[b]; } return { XtX: A }; })();
  const diag = Array.from({ length: p }, (_, j) => solve(XtX, Array.from({ length: p }, (_, i) => (i === j ? 1 : 0)))[j]);
  const coefs = names.map((nm, j) => { const se = Math.sqrt(Math.max(1e-30, s2 * diag[j + 1])); const t = m.coef![j + 1] / se; return { name: nm, coef: m.coef![j + 1], t: +t.toFixed(2), pValue: +(2 * (1 - normCdf(Math.abs(t)))).toFixed(4) }; });
  // Breusch–Pagan style: regress e^2 on X, LM = n R^2
  const e2 = res.map((e) => e * e);
  const aux = M.ridge(X, e2, 0);
  const fit = X.map((x) => aux.predict(x));
  const me2 = mean(e2);
  const r2 = 1 - e2.reduce((s, v, i) => s + (v - fit[i]) ** 2, 0) / (e2.reduce((s, v) => s + (v - me2) ** 2, 0) || 1);
  const lm = n * r2;
  const lag1 = corr(res.slice(1), res.slice(0, -1));
  const kurt = mean(res.map((e) => e ** 4)) / (mean(res.map((e) => e * e)) ** 2 || 1);
  return { coefs, residual: { breuschPaganLM: +lm.toFixed(1), heteroscedastic: lm > 3.84 * Math.max(1, p / 4) + p, lag1Autocorr: +lag1.toFixed(4), excessKurtosis: +(kurt - 3).toFixed(2) } };
}

export function permutationImportance(model: Model, X: Mat, y: Vec, names: string[], seed = 3) {
  const rand = rng(seed);
  const base = rmse(y, X.map((x) => model.predict(x)));
  return names.map((nm, j) => {
    const col = X.map((r) => r[j]);
    for (let i = col.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [col[i], col[k]] = [col[k], col[i]]; }
    const Xp = X.map((r, i) => { const c = [...r]; c[j] = col[i]; return c; });
    return { name: nm, importance: rmse(y, Xp.map((x) => model.predict(x))) - base };
  }).sort((a, b) => b.importance - a.importance).map((o) => ({ ...o, importance: clamp(o.importance / (base || 1), -1, 1) }));
}
