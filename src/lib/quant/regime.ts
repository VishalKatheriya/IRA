import { mean, std, Vec, quantile } from "./linalg";
import type { Candle } from "./delta";

/** GARCH(1,1) fit by Gaussian quasi-MLE over a coarse-to-fine grid (variance targeting). */
export function fitGarch(r: Vec) {
  const v0 = mean(r.map((x) => x * x)) || 1e-10;
  const ll = (a: number, b: number) => {
    const w = v0 * (1 - a - b);
    let h = v0, L = 0;
    for (const x of r) { L += -0.5 * (Math.log(h) + (x * x) / h); h = w + a * x * x + b * h; }
    return { L, h };
  };
  let best = { a: 0.05, b: 0.9, L: -Infinity, h: v0 };
  for (let a = 0.01; a <= 0.3; a += 0.02) for (let b = 0.5; a + b < 0.999; b += 0.02) { const { L, h } = ll(a, b); if (L > best.L) best = { a, b, L, h }; }
  for (let a = Math.max(0.001, best.a - 0.02); a <= best.a + 0.02; a += 0.004) for (let b = Math.max(0.3, best.b - 0.02); b <= best.b + 0.02 && a + b < 0.9995; b += 0.004) { const { L, h } = ll(a, b); if (L > best.L) best = { a, b, L, h }; }
  const omega = v0 * (1 - best.a - best.b);
  const persistence = best.a + best.b;
  const forecastVar = (steps: number, lastR: number) => {
    let h = omega + best.a * lastR * lastR + best.b * best.h; let tot = 0;
    for (let s = 0; s < steps; s++) { tot += h; h = omega + persistence * h; }
    return tot;
  };
  return { alpha: best.a, beta: best.b, omega, persistence, uncondVol: Math.sqrt(v0), currentVol: Math.sqrt(best.h), halfLife: Math.log(0.5) / Math.log(persistence), logLik: best.L, forecastVar };
}

/** 3-state Gaussian HMM on (return, abs-return) via Baum-Welch (scaled). Univariate on returns. */
export function fitHMM(r: Vec, K = 3, iters = 25) {
  const n = r.length;
  const s = std(r) || 1e-6;
  let mu = [quantile(r, 0.2), quantile(r, 0.5), quantile(r, 0.8)].slice(0, K);
  let sig = [s * 0.6, s * 0.8, s * 1.6].slice(0, K);
  let A = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => (i === j ? 0.95 : 0.05 / (K - 1))));
  let pi = new Array(K).fill(1 / K);
  const pdf = (x: number, m: number, sd: number) => Math.exp(-0.5 * ((x - m) / sd) ** 2) / (sd * 2.5066) + 1e-300;
  let alpha: number[][] = [], logLik = 0;
  for (let it = 0; it < iters; it++) {
    alpha = []; const c: number[] = [];
    for (let t = 0; t < n; t++) {
      const a = new Array(K).fill(0);
      for (let j = 0; j < K; j++) {
        const prior = t === 0 ? pi[j] : alpha[t - 1].reduce((acc, v, i) => acc + v * A[i][j], 0);
        a[j] = prior * pdf(r[t], mu[j], sig[j]);
      }
      const sc = a.reduce((x, y) => x + y, 0) || 1e-300; c.push(sc); alpha.push(a.map((v) => v / sc));
    }
    logLik = c.reduce((acc, v) => acc + Math.log(v), 0);
    const beta: number[][] = new Array(n); beta[n - 1] = new Array(K).fill(1);
    for (let t = n - 2; t >= 0; t--) {
      beta[t] = new Array(K).fill(0);
      for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) beta[t][i] += A[i][j] * pdf(r[t + 1], mu[j], sig[j]) * beta[t + 1][j];
      const sc = c[t + 1]; for (let i = 0; i < K; i++) beta[t][i] /= sc;
    }
    const gamma = alpha.map((a, t) => { const g = a.map((v, i) => v * beta[t][i]); const z = g.reduce((x, y) => x + y, 0) || 1; return g.map((v) => v / z); });
    const xiSum = Array.from({ length: K }, () => new Array(K).fill(0));
    for (let t = 0; t < n - 1; t++) {
      let z = 0; const xi = Array.from({ length: K }, () => new Array(K).fill(0));
      for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { xi[i][j] = alpha[t][i] * A[i][j] * pdf(r[t + 1], mu[j], sig[j]) * beta[t + 1][j]; z += xi[i][j]; }
      for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) xiSum[i][j] += xi[i][j] / (z || 1);
    }
    pi = gamma[0];
    A = xiSum.map((row) => { const z = row.reduce((x, y) => x + y, 0) || 1; return row.map((v) => v / z); });
    mu = mu.map((_, j) => { const w = gamma.reduce((acc, g) => acc + g[j], 0) || 1; return gamma.reduce((acc, g, t) => acc + g[j] * r[t], 0) / w; });
    sig = sig.map((_, j) => { const w = gamma.reduce((acc, g) => acc + g[j], 0) || 1; return Math.max(1e-8, Math.sqrt(gamma.reduce((acc, g, t) => acc + g[j] * (r[t] - mu[j]) ** 2, 0) / w)); });
  }
  const last = alpha[alpha.length - 1] ?? new Array(K).fill(1 / K);
  const order = sig.map((v, i) => i).sort((a, b) => sig[a] - sig[b]);
  const names = ["Calm", "Normal", "Turbulent"];
  const states = order.map((i, rank) => ({ name: names[rank] ?? `S${rank}`, mean: mu[i], vol: sig[i], prob: last[i], persistence: A[i][i] }));
  return { states, current: states.reduce((a, b) => (b.prob > a.prob ? b : a)), logLik };
}

/** Univariate Hawkes process (exponential kernel) MLE on event times in seconds; grid search. */
export function fitHawkes(times: number[]) {
  if (times.length < 30) return null;
  const t0 = times[0];
  const ts = times.map((t) => t - t0);
  const T = ts[ts.length - 1] || 1;
  let best = { mu: ts.length / T, a: 0, b: 1, L: -Infinity };
  for (const b of [0.1, 0.3, 1, 3, 10]) for (const ratio of [0, 0.2, 0.4, 0.6, 0.8, 0.9]) {
    const a = ratio * b; const mu = (ts.length / T) * (1 - ratio);
    if (mu <= 0) continue;
    let R = 0, L = 0;
    for (let i = 0; i < ts.length; i++) { if (i > 0) R = Math.exp(-b * (ts[i] - ts[i - 1])) * (1 + R); L += Math.log(mu + a * R); }
    L -= mu * T + (a / b) * ts.reduce((s, t) => s + (1 - Math.exp(-b * (T - t))), 0);
    if (L > best.L) best = { mu, a, b, L };
  }
  let R = 0; for (let i = 1; i < ts.length; i++) R = Math.exp(-best.b * (ts[i] - ts[i - 1])) * (1 + R);
  const nowIntensity = best.mu + best.a * R;
  return { baseline: best.mu, alpha: best.a, decay: best.b, branchingRatio: best.b ? best.a / best.b : 0, intensityNow: nowIntensity, excitation: nowIntensity / (best.mu || 1e-9) };
}

/** Multi-factor regime classification: never relies on a single indicator. */
export function classifyRegime(c: Candle[], opts: { garchVol: number; uncondVol: number; hmmState: string; flowImbalance?: number | null; bookImbalance?: number | null }) {
  const closes = c.map((k) => k.close);
  const n = closes.length;
  const lr = closes.slice(1).map((v, i) => Math.log(v / closes[i]));
  const w = (h: number) => lr.slice(-h);
  const trendStat = (h: number) => { const x = w(h); const s = std(x) || 1e-9; return (mean(x) / s) * Math.sqrt(x.length); }; // t-stat of drift
  const t60 = trendStat(60), t240 = trendStat(240);
  // structure: higher-highs / lower-lows over swing windows
  const seg = (a: number, b: number) => c.slice(n - a, n - b);
  const hh = Math.max(...seg(30, 0).map((k) => k.high)) > Math.max(...seg(60, 30).map((k) => k.high));
  const hl = Math.min(...seg(30, 0).map((k) => k.low)) > Math.min(...seg(60, 30).map((k) => k.low));
  const lh = !hh, ll = !hl;
  const structure = hh && hl ? 1 : lh && ll ? -1 : 0;
  // efficiency ratio (trendiness)
  const er = Math.abs(closes[n - 1] - closes[n - 61]) / (closes.slice(n - 61).reduce((s, v, i, a) => (i ? s + Math.abs(v - a[i - 1]) : s), 0) || 1e-9);
  const flow = opts.flowImbalance ?? 0, book = opts.bookImbalance ?? 0;
  const score = 0.35 * Math.tanh(t60 / 2) + 0.2 * Math.tanh(t240 / 2) + 0.2 * structure + 0.15 * Math.tanh(flow * 3) + 0.1 * Math.tanh(book * 2);
  const volRatio = opts.garchVol / (opts.uncondVol || 1e-9);
  const direction = score > 0.25 ? "Bullish" : score < -0.25 ? "Bearish" : "Sideways";
  const volatility = volRatio > 1.3 ? "High volatility" : volRatio < 0.75 ? "Low volatility" : "Normal volatility";
  // exhaustion: strong 240 trend but 60 momentum fading / opposing flow
  let phase = "Undetermined";
  if (direction !== "Sideways") {
    const sgn = Math.sign(score);
    if (Math.sign(t60) === sgn && er > 0.3) phase = "Trend continuation";
    else if (Math.sign(t240) === sgn && Math.sign(t60) !== sgn) phase = "Trend exhaustion";
    if (Math.sign(flow) === -sgn && Math.abs(flow) > 0.2) phase = "Possible reversal (flow divergence)";
  } else phase = er < 0.15 ? "Range / mean-reversion" : "Transition";
  return {
    direction, volatility, phase, score: +score.toFixed(3), hmmState: opts.hmmState,
    components: { driftT60: +t60.toFixed(2), driftT240: +t240.toFixed(2), structure, efficiencyRatio: +er.toFixed(3), flowImbalance: flow, bookImbalance: book, volRatio: +volRatio.toFixed(2) },
  };
}
