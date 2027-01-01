import type { Candle } from "./delta";
import { mean, std, median, quantile, Vec, Mat, corr } from "./linalg";

export const FEATURE_NAMES = [
  "ret_1", "ret_3", "ret_5", "ret_15", "ret_60",
  "vol_15", "vol_60", "vol_ratio", "range_pos_30", "hl_range",
  "body_ratio", "upper_wick", "lower_wick", "volume_z", "signed_vol_5",
  "signed_vol_15", "vwap_dev_60", "ema_spread", "kalman_slope", "rsi_14",
  "parkinson_vol", "ret_autocorr", "tod_sin", "tod_cos",
] as const;

/**
 * Builds a causal feature matrix: every feature at index i uses only candles[0..i].
 * signed_vol uses the candle-direction proxy (close vs open) because historical aggressor
 * flags are not available from candles — this is a documented approximation, not true CVD.
 */
export function buildFeatures(c: Candle[]): { X: Mat; validFrom: number } {
  const n = c.length;
  const lr = c.map((k, i) => (i === 0 ? 0 : Math.log(k.close / c[i - 1].close)));
  const X: Mat = new Array(n);
  let emaF = c[0]?.close ?? 0, emaS = emaF;
  let kx = c[0]?.close ?? 0, kv = 0, P = [[1, 0], [0, 1]];
  let gain = 0, loss = 0;
  const volLogs = c.map((k) => Math.log(1 + k.volume));
  for (let i = 0; i < n; i++) {
    const k = c[i];
    emaF += (2 / 13) * (k.close - emaF); emaS += (2 / 49) * (k.close - emaS);
    // local linear trend Kalman filter (level, slope)
    {
      const q = 1e-4 * k.close * 1e-2, r = (k.high - k.low + 1e-12) ** 2;
      const xp = kx + kv; const P00 = P[0][0] + 2 * P[0][1] + P[1][1] + q, P01 = P[0][1] + P[1][1], P11 = P[1][1] + q * 0.01;
      const S = P00 + r; const K0 = P00 / S, K1 = P01 / S; const innov = k.close - xp;
      kx = xp + K0 * innov; kv = kv + K1 * innov;
      P = [[(1 - K0) * P00, (1 - K0) * P01], [P01 - K1 * P00, P11 - K1 * P01]];
    }
    if (i > 0) { const d = k.close - c[i - 1].close; gain = (gain * 13 + Math.max(d, 0)) / 14; loss = (loss * 13 + Math.max(-d, 0)) / 14; }
    if (i < 61) { X[i] = []; continue; }
    const r = (h: number) => Math.log(k.close / c[i - h].close);
    const win = (h: number) => lr.slice(i - h + 1, i + 1);
    const v15 = std(win(15)), v60 = std(win(60));
    const last30 = c.slice(i - 29, i + 1);
    const hi30 = Math.max(...last30.map((x) => x.high)), lo30 = Math.min(...last30.map((x) => x.low));
    const rng = k.high - k.low || 1e-12;
    const vl = volLogs.slice(i - 59, i + 1);
    const sv = (h: number) => { let s = 0, t = 0; for (let j = i - h + 1; j <= i; j++) { s += Math.sign(c[j].close - c[j].open) * c[j].volume; t += c[j].volume; } return t ? s / t : 0; };
    let pv = 0, vv = 0; for (let j = i - 59; j <= i; j++) { const tp = (c[j].high + c[j].low + c[j].close) / 3; pv += tp * c[j].volume; vv += c[j].volume; }
    const vwap = vv ? pv / vv : k.close;
    const park = Math.sqrt(mean(c.slice(i - 14, i + 1).map((x) => Math.log(x.high / Math.max(x.low, 1e-12)) ** 2)) / (4 * Math.log(2)));
    const w30 = win(31);
    const ac = corr(w30.slice(1), w30.slice(0, -1));
    const tod = ((k.time % 86400) / 86400) * 2 * Math.PI;
    const rsi = loss === 0 ? 1 : gain / (gain + loss);
    X[i] = [
      r(1), r(3), r(5), r(15), r(60),
      v15, v60, v60 ? v15 / v60 : 1, hi30 > lo30 ? (k.close - lo30) / (hi30 - lo30) : 0.5, rng / k.close,
      (k.close - k.open) / rng, (k.high - Math.max(k.open, k.close)) / rng, (Math.min(k.open, k.close) - k.low) / rng,
      (volLogs[i] - mean(vl)) / (std(vl) || 1), sv(5),
      sv(15), Math.log(k.close / vwap), (emaF - emaS) / k.close, kv / k.close, rsi - 0.5,
      park, Number.isFinite(ac) ? ac : 0, Math.sin(tod), Math.cos(tod),
    ];
  }
  return { X, validFrom: 61 };
}

/** Forward log-return labels at horizon h (in bars). NaN when unavailable (end of series). */
export function forwardReturns(c: Candle[], h: number): Vec {
  return c.map((k, i) => (i + h < c.length ? Math.log(c[i + h].close / k.close) : NaN));
}

/** Robust scaler (median / IQR) fit on training rows only to avoid leakage. */
export interface Scaler { med: Vec; iqr: Vec }
export function fitScaler(X: Mat): Scaler {
  const p = X[0].length;
  const med: Vec = [], iqr: Vec = [];
  for (let j = 0; j < p; j++) {
    const col = X.map((r) => r[j]);
    med.push(median(col));
    iqr.push(quantile(col, 0.75) - quantile(col, 0.25) || std(col) || 1);
  }
  return { med, iqr };
}
export function applyScaler(s: Scaler, x: Vec): Vec { return x.map((v, j) => Math.max(-6, Math.min(6, (v - s.med[j]) / s.iqr[j]))); }

/** Variance inflation factors via auxiliary regressions (multicollinearity detection). */
export function correlationPruning(X: Mat, names: readonly string[], threshold = 0.92): { keep: number[]; dropped: { name: string; with: string; r: number }[] } {
  const p = X[0].length;
  const cols = Array.from({ length: p }, (_, j) => X.map((r) => r[j]));
  const keep: number[] = [];
  const dropped: { name: string; with: string; r: number }[] = [];
  for (let j = 0; j < p; j++) {
    let bad = -1, br = 0;
    for (const k of keep) { const r = corr(cols[j], cols[k]); if (Math.abs(r) > threshold) { bad = k; br = r; break; } }
    if (bad >= 0) dropped.push({ name: names[j], with: names[bad], r: +br.toFixed(3) }); else keep.push(j);
  }
  return { keep, dropped };
}

/** Population stability index for drift detection. */
export function psi(ref: Vec, cur: Vec, bins = 10): number {
  if (ref.length < 20 || cur.length < 5) return 0;
  const edges = Array.from({ length: bins - 1 }, (_, b) => quantile(ref, (b + 1) / bins));
  const hist = (a: Vec) => { const h = new Array(bins).fill(1e-4); for (const v of a) { let k = 0; while (k < edges.length && v > edges[k]) k++; h[k] += 1; } const s = h.reduce((x, y) => x + y, 0); return h.map((x) => x / s); };
  const r = hist(ref), c = hist(cur);
  return r.reduce((s, rv, k) => s + (c[k] - rv) * Math.log(c[k] / rv), 0);
}
