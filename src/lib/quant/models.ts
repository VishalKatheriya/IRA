import { Mat, Vec, gram, solve, inverse, mean, dot, sigmoid, rng, clamp } from "./linalg";

export interface Model {
  name: string;
  family: "baseline" | "linear" | "nonlinear" | "robust" | "probabilistic" | "online";
  params: Record<string, number>;
  predict(x: Vec): number;
  coef?: Vec;
  /** Predictive std (Bayesian models only). */
  predictStd?(x: Vec): number;
}

const linPredict = (w: Vec) => (x: Vec) => { let s = w[0]; for (let j = 0; j < x.length; j++) s += w[j + 1] * x[j]; return s; };

export function zeroBaseline(): Model { return { name: "Baseline: zero return (random walk)", family: "baseline", params: {}, predict: () => 0 }; }
export function meanBaseline(y: Vec): Model { const m = mean(y); return { name: "Baseline: historical mean", family: "baseline", params: {}, predict: () => m }; }

/** OLS / Ridge closed form; intercept not penalised. */
export function ridge(X: Mat, y: Vec, lambda: number, w?: Vec): Model {
  const { XtX, Xty } = gram(X, y, w);
  const n = w ? w.reduce((a, b) => a + b, 0) : X.length;
  for (let j = 1; j < XtX.length; j++) XtX[j][j] += lambda * n + 1e-9;
  const coef = solve(XtX, Xty);
  return { name: lambda === 0 ? "OLS" : "Ridge", family: "linear", params: { lambda }, predict: linPredict(coef), coef };
}

/** Elastic Net via cyclic coordinate descent on standardized features (Lasso when alpha=1). */
export function elasticNet(X: Mat, y: Vec, lambda: number, alpha: number, iters = 60): Model {
  const n = X.length, p = X[0].length;
  const ym = mean(y);
  const r = y.map((v) => v - ym);
  const b = new Array(p).fill(0);
  const colSq = new Array(p).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) colSq[j] += X[i][j] * X[i][j];
  for (let it = 0; it < iters; it++) {
    let maxDelta = 0;
    for (let j = 0; j < p; j++) {
      if (colSq[j] === 0) continue;
      let rho = 0;
      for (let i = 0; i < n; i++) rho += X[i][j] * (r[i] + X[i][j] * b[j]);
      rho /= n;
      const z = colSq[j] / n;
      const l1 = lambda * alpha, l2 = lambda * (1 - alpha);
      const nb = Math.sign(rho) * Math.max(Math.abs(rho) - l1, 0) / (z + l2);
      const d = nb - b[j];
      if (d !== 0) { for (let i = 0; i < n; i++) r[i] -= X[i][j] * d; b[j] = nb; }
      maxDelta = Math.max(maxDelta, Math.abs(d));
    }
    if (maxDelta < 1e-9) break;
  }
  // features are standardized with mean ~0, so intercept ≈ ym
  const coef = [ym, ...b];
  return { name: alpha >= 0.999 ? "Lasso" : "Elastic Net", family: "linear", params: { lambda, alpha }, predict: linPredict(coef), coef };
}

/** Huber regression via IRLS (robust to fat-tailed returns). */
export function huber(X: Mat, y: Vec, delta: number, lambda = 1e-4, iters = 12): Model {
  let m = ridge(X, y, lambda);
  for (let it = 0; it < iters; it++) {
    const res = y.map((v, i) => v - m.predict(X[i]));
    const s = 1.4826 * medianAbs(res) || 1e-9;
    const w = res.map((e) => { const a = Math.abs(e) / s; return a <= delta ? 1 : delta / a; });
    m = ridge(X, y, lambda, w);
  }
  return { ...m, name: "Huber", family: "robust", params: { delta, lambda } };
}

/** Linear quantile regression via IRLS approximation of the pinball loss. */
export function quantileReg(X: Mat, y: Vec, tau: number, iters = 25, lambda = 1e-4): Model {
  let m = ridge(X, y, lambda);
  for (let it = 0; it < iters; it++) {
    const w = y.map((v, i) => { const e = v - m.predict(X[i]); const a = Math.max(Math.abs(e), 1e-7); return (e >= 0 ? tau : 1 - tau) / a; });
    m = ridge(X, y, lambda, w);
  }
  return { ...m, name: `Quantile(${tau})`, family: "probabilistic", params: { tau } };
}

/** Bayesian ridge (evidence approximation with fixed precision ratio) giving predictive std. */
export function bayesianRidge(X: Mat, y: Vec, alphaPrior: number): Model {
  const { XtX, Xty } = gram(X, y);
  const m0 = ridge(X, y, 0);
  const res = y.map((v, i) => v - m0.predict(X[i]));
  const sigma2 = res.reduce((s, e) => s + e * e, 0) / Math.max(1, y.length - XtX.length);
  const beta = 1 / Math.max(sigma2, 1e-18);
  const A = XtX.map((r, i) => r.map((v, j) => beta * v + (i === j && i > 0 ? alphaPrior : 0) + (i === j ? 1e-12 : 0)));
  const S = inverse(A);
  const coef = S.map((r) => beta * dot(r, Xty));
  const predict = linPredict(coef);
  return {
    name: "Bayesian Ridge", family: "probabilistic", params: { alphaPrior }, predict, coef,
    predictStd: (x: Vec) => { const phi = [1, ...x]; let v = 0; for (let i = 0; i < phi.length; i++) for (let j = 0; j < phi.length; j++) v += phi[i] * S[i][j] * phi[j]; return Math.sqrt(sigma2 + Math.max(v, 0)); },
  };
}

/** Degree-2 polynomial expansion on top-k features (nonlinear regression with ridge penalty). */
export function polyExpand(x: Vec, idx: number[]): Vec {
  const out = [...x];
  for (let a = 0; a < idx.length; a++) for (let b = a; b < idx.length; b++) out.push(x[idx[a]] * x[idx[b]]);
  return out;
}
export function polynomialRidge(X: Mat, y: Vec, lambda: number, idx: number[]): Model {
  const Xp = X.map((r) => polyExpand(r, idx));
  const m = ridge(Xp, y, lambda);
  return { name: "Polynomial Ridge (deg 2)", family: "nonlinear", params: { lambda, k: idx.length }, predict: (x) => m.predict(polyExpand(x, idx)) };
}

/** Hinge-spline expansion (additive spline / GAM-like) on selected features. */
export function splineExpand(x: Vec, idx: number[]): Vec {
  const out = [...x];
  for (const j of idx) for (const k of [-1, 0, 1]) out.push(Math.max(0, x[j] - k));
  return out;
}
export function splineGAM(X: Mat, y: Vec, lambda: number, idx: number[]): Model {
  const m = ridge(X.map((r) => splineExpand(r, idx)), y, lambda);
  return { name: "Additive Spline (GAM-like)", family: "nonlinear", params: { lambda, k: idx.length }, predict: (x) => m.predict(splineExpand(x, idx)) };
}

/** Histogram gradient boosting with shallow trees (depth ≤ 3). */
interface Node { f: number; t: number; l: Node | number; r: Node | number }
function evalTree(n: Node | number, x: Vec): number { while (typeof n !== "number") n = x[n.f] <= n.t ? n.l : n.r; return n; }
export function gradientBoosting(X: Mat, y: Vec, opts: { trees: number; depth: number; lr: number; minLeaf: number; subsample: number; seed?: number }): Model {
  const n = X.length, p = X[0].length, BINS = 24;
  const rand = rng(opts.seed ?? 7);
  const thresholds: number[][] = [];
  for (let j = 0; j < p; j++) {
    const col = X.map((r) => r[j]).sort((a, b) => a - b);
    const th: number[] = [];
    for (let b = 1; b < BINS; b++) th.push(col[Math.floor((b / BINS) * (n - 1))]);
    thresholds.push([...new Set(th)]);
  }
  const base = mean(y);
  const pred = new Array(n).fill(base);
  const trees: (Node | number)[] = [];
  const build = (rows: number[], g: Vec, depth: number): Node | number => {
    const gm = mean(rows.map((i) => g[i]));
    if (depth === 0 || rows.length < 2 * opts.minLeaf) return gm;
    let best = { gain: 0, f: -1, t: 0 };
    const tot = rows.reduce((s, i) => s + g[i], 0);
    for (let j = 0; j < p; j++) {
      const th = thresholds[j];
      const sums = new Array(th.length + 1).fill(0), cnts = new Array(th.length + 1).fill(0);
      for (const i of rows) {
        const v = X[i][j]; let lo = 0, hi = th.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (v <= th[mid]) hi = mid; else lo = mid + 1; }
        sums[lo] += g[i]; cnts[lo]++;
      }
      let ls = 0, lc = 0;
      for (let b = 0; b < th.length; b++) {
        ls += sums[b]; lc += cnts[b];
        const rc = rows.length - lc;
        if (lc < opts.minLeaf || rc < opts.minLeaf) continue;
        const gain = (ls * ls) / lc + ((tot - ls) ** 2) / rc - (tot * tot) / rows.length;
        if (gain > best.gain) best = { gain, f: j, t: th[b] };
      }
    }
    if (best.f < 0) return gm;
    const L: number[] = [], R: number[] = [];
    for (const i of rows) (X[i][best.f] <= best.t ? L : R).push(i);
    return { f: best.f, t: best.t, l: build(L, g, depth - 1), r: build(R, g, depth - 1) };
  };
  for (let t = 0; t < opts.trees; t++) {
    const g = y.map((v, i) => v - pred[i]);
    const rows: number[] = [];
    for (let i = 0; i < n; i++) if (rand() < opts.subsample) rows.push(i);
    const tree = build(rows, g, opts.depth);
    trees.push(tree);
    for (let i = 0; i < n; i++) pred[i] += opts.lr * evalTree(tree, X[i]);
  }
  return {
    name: "Gradient Boosting (hist trees)", family: "nonlinear",
    params: { trees: opts.trees, depth: opts.depth, lr: opts.lr, minLeaf: opts.minLeaf },
    predict: (x) => { let s = base; for (const tr of trees) s += opts.lr * evalTree(tr, x); return s; },
  };
}

/** Online SGD linear regressor (supports incremental updates after deployment). */
export function onlineSGD(X: Mat, y: Vec, lr: number, l2: number, epochs = 2): Model & { update(x: Vec, y: number): void } {
  const p = X[0].length;
  const w = new Array(p + 1).fill(0);
  const ys = Math.max(1e-12, Math.sqrt(mean(y.map((v) => v * v))));
  const step = (x: Vec, t: number, eta: number) => {
    const e = (linPredict(w)(x) - t) / ys;
    w[0] -= eta * e;
    for (let j = 0; j < p; j++) w[j + 1] -= eta * (e * x[j] + l2 * w[j + 1] / ys);
  };
  for (let ep = 0; ep < epochs; ep++) for (let i = 0; i < X.length; i++) step(X[i], y[i], lr / (1 + ep));
  const sc = (x: Vec) => linPredict(w)(x);
  return { name: "Online SGD", family: "online", params: { lr, l2 }, predict: (x) => sc(x) * 1, coef: w, update: (x, t) => step(x, t, lr * 0.5) };
}

/** L2 logistic regression via Newton/IRLS for direction classification. */
export function logistic(X: Mat, yb: Vec, lambda: number, iters = 15): { predict(x: Vec): number; coef: Vec } {
  const p = X[0].length + 1;
  let w = new Array(p).fill(0);
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    const g = new Array(p).fill(0);
    for (let i = 0; i < X.length; i++) {
      const phi = [1, ...X[i]];
      const pr = sigmoid(dot(w, phi));
      const s = pr * (1 - pr) + 1e-6;
      for (let a = 0; a < p; a++) { g[a] += (pr - yb[i]) * phi[a]; for (let b = a; b < p; b++) H[a][b] += s * phi[a] * phi[b]; }
    }
    for (let a = 0; a < p; a++) { for (let b = 0; b < a; b++) H[a][b] = H[b][a]; if (a > 0) { H[a][a] += lambda * X.length; g[a] += lambda * X.length * w[a]; } }
    const d = solve(H, g);
    const nw = w.map((v, i) => v - d[i]);
    const ch = Math.max(...d.map(Math.abs));
    w = nw;
    if (ch < 1e-7) break;
  }
  return { predict: (x) => sigmoid(dot(w, [1, ...x])), coef: w };
}

/** Isotonic regression (pool adjacent violators) for probability calibration. */
export function isotonicCalibrator(scores: Vec, outcomes: Vec): (s: number) => number {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[a] - scores[b]);
  // Pool tied scores first (otherwise a constant-score model gets an arbitrary step function).
  const groups: { x: number; y: number; w: number }[] = [];
  for (const i of idx) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.x - scores[i]) < 1e-15) { g.y = (g.y * g.w + outcomes[i]) / (g.w + 1); g.w++; }
    else groups.push({ x: scores[i], y: outcomes[i], w: 1 });
  }
  const blocks: { x: number; y: number; w: number }[] = [];
  for (const gr of groups) {
    blocks.push({ ...gr });
    while (blocks.length > 1 && blocks[blocks.length - 2].y >= blocks[blocks.length - 1].y) {
      const b = blocks.pop()!, a = blocks.pop()!;
      blocks.push({ x: b.x, y: (a.y * a.w + b.y * b.w) / (a.w + b.w), w: a.w + b.w });
    }
  }
  const xs = blocks.map((b) => b.x), ys = blocks.map((b) => clamp(b.y, 0.02, 0.98));
  return (s: number) => {
    if (!xs.length) return 0.5;
    if (s <= xs[0]) return ys[0];
    for (let i = 1; i < xs.length; i++) if (s <= xs[i]) return ys[i];
    return ys[ys.length - 1];
  };
}

function medianAbs(a: Vec) { const s = a.map(Math.abs).sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; }
