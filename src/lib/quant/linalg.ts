export type Mat = number[][];
export type Vec = number[];

export const mean = (a: Vec) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const std = (a: Vec) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
export const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const quantile = (a: Vec, q: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const pos = (s.length - 1) * q; const lo = Math.floor(pos); const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
};
export const median = (a: Vec) => quantile(a, 0.5);
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export const sigmoid = (z: number) => 1 / (1 + Math.exp(-clamp(z, -35, 35)));

/** Solve A x = b (A symmetric positive-definite-ish) with Gaussian elimination + partial pivoting. */
export function solve(A: Mat, b: Vec): Vec {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = Math.abs(M[c][c]) < 1e-12 ? 1e-12 : M[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / piv;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / (Math.abs(M[r][r]) < 1e-12 ? 1e-12 : M[r][r]);
  }
  return x;
}

/** Inverse via repeated solves (small matrices only). */
export function inverse(A: Mat): Mat {
  const n = A.length;
  const cols = Array.from({ length: n }, (_, j) => solve(A, Array.from({ length: n }, (_, i) => (i === j ? 1 : 0))));
  return Array.from({ length: n }, (_, i) => cols.map((c) => c[i]));
}

/** Weighted X'WX and X'Wy with intercept column prepended. */
export function gram(X: Mat, y: Vec, w?: Vec): { XtX: Mat; Xty: Vec } {
  const p = X[0].length + 1;
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array(p).fill(0);
  const row = new Array(p);
  for (let i = 0; i < X.length; i++) {
    row[0] = 1; for (let j = 1; j < p; j++) row[j] = X[i][j - 1];
    const wi = w ? w[i] : 1;
    for (let a = 0; a < p; a++) {
      const ra = row[a] * wi;
      Xty[a] += ra * y[i];
      for (let b = a; b < p; b++) XtX[a][b] += ra * row[b];
    }
  }
  for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) XtX[a][b] = XtX[b][a];
  return { XtX, Xty };
}

export function corr(a: Vec, b: Vec): number {
  const ma = mean(a), mb = mean(b);
  let sab = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; sa += da * da; sb += db * db; }
  return sa && sb ? sab / Math.sqrt(sa * sb) : 0;
}

/** Normal CDF (Abramowitz-Stegun). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/** Deterministic PRNG for reproducible optimisation. */
export function rng(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
