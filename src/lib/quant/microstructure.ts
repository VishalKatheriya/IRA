import type { L2Book, Trade, Candle } from "./delta";
import { mean, quantile, std } from "./linalg";

/**
 * Liquidity Intelligence: computed ONLY from the live L2 snapshot (resting orders) and
 * separately from executed volume (candles / trades). These are never mixed.
 */
export function analyseBook(book: L2Book, contractValue: number, prevBook?: L2Book | null) {
  const bid = book.buy[0]?.price ?? 0, ask = book.sell[0]?.price ?? 0;
  if (!bid || !ask) return null;
  const mid = (bid + ask) / 2;
  const spread = ask - bid;
  const notional = (l: { price: number; size: number }) => l.price * l.size * contractValue;
  const within = (pct: number) => {
    const b = book.buy.filter((l) => l.price >= mid * (1 - pct)).reduce((s, l) => s + notional(l), 0);
    const a = book.sell.filter((l) => l.price <= mid * (1 + pct)).reduce((s, l) => s + notional(l), 0);
    return { bid: b, ask: a, imbalance: b + a ? (b - a) / (b + a) : 0 };
  };
  const bands = [0.001, 0.0025, 0.005, 0.01].map((p) => ({ pct: p * 100, ...within(p) }));
  const totalBid = book.buy.reduce((s, l) => s + notional(l), 0), totalAsk = book.sell.reduce((s, l) => s + notional(l), 0);
  // Concentration (Herfindahl) of resting liquidity per side
  const hhi = (ls: { price: number; size: number }[]) => { const t = ls.reduce((s, l) => s + l.size, 0) || 1; return ls.reduce((s, l) => s + (l.size / t) ** 2, 0); };
  // Walls: levels with size > mean + 2.5 sd
  const walls = (ls: { price: number; size: number }[], side: "bid" | "ask") => {
    const sz = ls.map((l) => l.size); const th = mean(sz) + 2.5 * std(sz);
    return ls.filter((l) => l.size > th).slice(0, 6).map((l) => ({ side, price: l.price, size: l.size, notional: notional(l), distancePct: ((l.price - mid) / mid) * 100 }));
  };
  // Liquidity gaps: price jumps between consecutive levels > 4x tick median
  const gaps = (ls: { price: number }[]) => { const d = ls.slice(1).map((l, i) => Math.abs(l.price - ls[i].price)); const md = quantile(d, 0.5) || 1e-9; return ls.slice(1).map((l, i) => ({ from: ls[i].price, to: l.price, size: d[i] })).filter((g) => g.size > 4 * md).slice(0, 5); };
  // Price impact: walk the book for given notional sizes
  const impact = (usd: number, side: "buy" | "sell") => {
    const ls = side === "buy" ? book.sell : book.buy;
    let rem = usd, cost = 0, qty = 0;
    for (const l of ls) { const n = notional(l); const take = Math.min(n, rem); cost += take; qty += take / l.price; rem -= take; if (rem <= 0) break; }
    if (rem > 0) return { usd, avgPrice: null as number | null, slippagePct: null as number | null, insufficient: true };
    const avg = cost / qty; const ref = side === "buy" ? ask : bid;
    return { usd, avgPrice: avg, slippagePct: (Math.abs(avg - ref) / ref) * 100, insufficient: false };
  };
  // Replenishment / depletion vs previous snapshot (by price level)
  let dynamics: { bidChangePct: number; askChangePct: number; cancelledNearTouch: number; replenished: number; spoofSuspects: { price: number; side: string; change: number }[] } | null = null;
  if (prevBook) {
    const mapP = (ls: { price: number; size: number }[]) => new Map(ls.map((l) => [l.price, l.size]));
    const pb = mapP(prevBook.buy), pa = mapP(prevBook.sell);
    const prevBid = prevBook.buy.reduce((s, l) => s + notional(l), 0), prevAsk = prevBook.sell.reduce((s, l) => s + notional(l), 0);
    let cancelled = 0, repl = 0; const spoof: { price: number; side: string; change: number }[] = [];
    const big = quantile([...prevBook.buy, ...prevBook.sell].map((l) => l.size), 0.95);
    for (const [m, cur, side] of [[pb, book.buy, "bid"], [pa, book.sell, "ask"]] as const) {
      const cm = mapP(cur);
      for (const [p, s] of m) {
        const now = cm.get(p) ?? 0;
        const near = Math.abs(p - mid) / mid < 0.003;
        if (near && now < s) cancelled += (s - now);
        if (near && now > s) repl += (now - s);
        if (s >= big && now < s * 0.2 && near) spoof.push({ price: p, side, change: now - s });
      }
    }
    dynamics = { bidChangePct: prevBid ? ((totalBid - prevBid) / prevBid) * 100 : 0, askChangePct: prevAsk ? ((totalAsk - prevAsk) / prevAsk) * 100 : 0, cancelledNearTouch: cancelled, replenished: repl, spoofSuspects: spoof.slice(0, 5) };
  }
  let cb = 0, ca = 0;
  const ladder = {
    bids: book.buy.slice(0, 60).map((l) => { cb += notional(l); return { price: l.price, size: l.size, notional: notional(l), cum: cb }; }),
    asks: book.sell.slice(0, 60).map((l) => { ca += notional(l); return { price: l.price, size: l.size, notional: notional(l), cum: ca }; }),
  };
  const upside = walls(book.sell, "ask"), downside = walls(book.buy, "bid");
  return {
    mid, bid, ask, spread, spreadBps: (spread / mid) * 1e4, totalBidUsd: totalBid, totalAskUsd: totalAsk,
    imbalance: totalBid + totalAsk ? (totalBid - totalAsk) / (totalBid + totalAsk) : 0, bands,
    concentration: { bid: hhi(book.buy), ask: hhi(book.sell) },
    upsideLiquidity: upside, downsideLiquidity: downside,
    gaps: { ask: gaps(book.sell), bid: gaps(book.buy) },
    impact: [10_000, 50_000, 250_000, 1_000_000].map((u) => ({ buy: impact(u, "buy"), sell: impact(u, "sell") })),
    impactFn: impact, dynamics, ladder,
    levelsPerSide: { bid: book.buy.length, ask: book.sell.length },
  };
}

/** Executed-volume profile from candles (High Volume Nodes) — executed volume, not resting orders. */
export function volumeProfile(c: Candle[], bins = 40) {
  const lo = Math.min(...c.map((k) => k.low)), hi = Math.max(...c.map((k) => k.high));
  const w = (hi - lo) / bins || 1;
  const vol = new Array(bins).fill(0);
  for (const k of c) { const tp = (k.high + k.low + k.close) / 3; vol[Math.min(bins - 1, Math.floor((tp - lo) / w))] += k.volume; }
  const tot = vol.reduce((a, b) => a + b, 0) || 1;
  const nodes = vol.map((v, i) => ({ price: lo + (i + 0.5) * w, volume: v, share: v / tot }));
  const poc = nodes.reduce((a, b) => (b.volume > a.volume ? b : a));
  const hvnTh = quantile(vol, 0.85), lvnTh = quantile(vol, 0.15);
  return { poc: poc.price, hvn: nodes.filter((n) => n.volume >= hvnTh).map((n) => n.price), lvn: nodes.filter((n) => n.volume <= lvnTh).map((n) => n.price), nodes };
}

/** Swing-point liquidity pools (inferred stop clusters above highs / below lows). Labeled as inferred. */
export function swingPools(c: Candle[], lookback = 5) {
  const highs: number[] = [], lows: number[] = [];
  for (let i = lookback; i < c.length - lookback; i++) {
    const win = c.slice(i - lookback, i + lookback + 1);
    if (c[i].high === Math.max(...win.map((k) => k.high))) highs.push(c[i].high);
    if (c[i].low === Math.min(...win.map((k) => k.low))) lows.push(c[i].low);
  }
  const last = c[c.length - 1].close;
  const swept = (lvl: number, dir: 1 | -1) => c.slice(-30).some((k) => (dir === 1 ? k.high > lvl && k.close < lvl : k.low < lvl && k.close > lvl));
  return {
    above: highs.filter((h) => h > last).sort((a, b) => a - b).slice(0, 4).map((p) => ({ price: p, sweptRecently: swept(p, 1) })),
    below: lows.filter((l) => l < last).sort((a, b) => b - a).slice(0, 4).map((p) => ({ price: p, sweptRecently: swept(p, -1) })),
    recentSweeps: [...highs.filter((h) => swept(h, 1)).map((p) => ({ price: p, type: "buy-side sweep" })), ...lows.filter((l) => swept(l, -1)).map((p) => ({ price: p, type: "sell-side sweep" }))].slice(-4),
  };
}

/** Probabilistic participant flow classification from anonymous executed trades. */
export function analyseFlow(trades: Trade[], contractValue: number) {
  if (trades.length < 10) return null;
  const t = [...trades].sort((a, b) => a.ts - b.ts);
  const notionals = t.map((x) => x.price * x.size * contractValue);
  const p50 = quantile(notionals, 0.5), p90 = quantile(notionals, 0.9), p99 = quantile(notionals, 0.99);
  const bucket = (n: number) => (n >= p99 ? "extreme" : n >= p90 ? "large" : n >= p50 ? "medium" : "small");
  const agg: Record<string, { buy: number; sell: number; count: number }> = { small: { buy: 0, sell: 0, count: 0 }, medium: { buy: 0, sell: 0, count: 0 }, large: { buy: 0, sell: 0, count: 0 }, extreme: { buy: 0, sell: 0, count: 0 } };
  let cvd = 0; const cvdSeries: { ts: number; cvd: number; price: number }[] = [];
  const largeMarkers: { ts: number; price: number; side: string; notional: number; bucket: string }[] = [];
  t.forEach((x, i) => {
    const n = notionals[i]; const b = bucket(n);
    agg[b][x.side] += n; agg[b].count++;
    cvd += x.side === "buy" ? n : -n;
    cvdSeries.push({ ts: x.ts, cvd, price: x.price });
    if (b === "large" || b === "extreme") largeMarkers.push({ ts: x.ts, price: x.price, side: x.side, notional: n, bucket: b });
  });
  const buyN = t.reduce((s, x, i) => s + (x.side === "buy" ? notionals[i] : 0), 0), sellN = t.reduce((s, x, i) => s + (x.side === "sell" ? notionals[i] : 0), 0);
  const imbalance = buyN + sellN ? (buyN - sellN) / (buyN + sellN) : 0;
  const largeBuy = agg.large.buy + agg.extreme.buy, largeSell = agg.large.sell + agg.extreme.sell;
  const largeImb = largeBuy + largeSell ? (largeBuy - largeSell) / (largeBuy + largeSell) : 0;
  const priceChange = (t[t.length - 1].price - t[0].price) / t[0].price;
  // Absorption: heavy aggressive flow one way with little price progress
  const efficiency = Math.abs(priceChange) / (Math.abs(imbalance) + 1e-6);
  const inferences: string[] = [];
  if (Math.abs(imbalance) > 0.25 && Math.abs(priceChange) < 0.0005) inferences.push(imbalance > 0 ? "Possible absorption of aggressive buying (passive sellers)" : "Possible absorption of aggressive selling (passive buyers)");
  if (largeImb > 0.3 && priceChange >= 0) inferences.push("Large-volume buying pressure — possible accumulation");
  if (largeImb < -0.3 && priceChange <= 0) inferences.push("Large-volume selling pressure — possible distribution");
  if (largeImb > 0.3 && priceChange < 0) inferences.push("Large buyers active into falling price — possible accumulation into weakness");
  if (largeImb < -0.3 && priceChange > 0) inferences.push("Large sellers active into rising price — possible distribution into strength");
  // Trade clustering: share of trades within 1s of previous
  const clustered = t.slice(1).filter((x, i) => x.ts - t[i].ts < 1000).length / Math.max(1, t.length - 1);
  return {
    window: { trades: t.length, fromTs: t[0].ts, toTs: t[t.length - 1].ts },
    thresholds: { p50, p90, p99 }, buckets: agg, aggressiveBuyUsd: buyN, aggressiveSellUsd: sellN, imbalance, largeImbalance: largeImb,
    cvd, cvdSeries, largeMarkers: largeMarkers.slice(-40), priceChangePct: priceChange * 100, efficiency, clustering: clustered,
    inferences, disclaimer: "Size buckets are probabilistic flow estimates from anonymous prints; they do not identify institutions or retail traders.",
  };
}
