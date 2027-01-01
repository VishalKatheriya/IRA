// Delta Exchange public, read-only REST connector.
// Endpoints verified against the live API: /v2/products, /v2/tickers/{s}, /v2/l2orderbook/{s},
// /v2/trades/{s}, /v2/history/candles (max ~4000 candles per request, also FUNDING:/MARK:/OI: prefixes).
// No API keys are used. No order endpoints are used anywhere in this project.

export const DELTA_BASE = process.env.DELTA_API_BASE || "https://api.india.delta.exchange/v2";

export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }
export interface Product {
  symbol: string; contractValue: number; tickSize: number; makerFee: number; takerFee: number;
  initialMargin: number; maintenanceMargin: number; maxLeverage: number; base: string; quote: string; contractType: string;
}
export interface L2Level { price: number; size: number }
export interface L2Book { buy: L2Level[]; sell: L2Level[]; ts: number }
export interface Trade { price: number; size: number; ts: number; side: "buy" | "sell" }
export interface Ticker { close: number; mark: number; oi: number; funding: number; turnoverUsd: number; volume: number; high: number; low: number; ts: number }

async function getJson<T>(path: string, timeoutMs = 15000, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(`${DELTA_BASE}${path}`, { signal: ctrl.signal, cache: "no-store", headers: { Accept: "application/json" } });
      clearTimeout(t);
      if (!res.ok) throw new Error(`Delta ${path} HTTP ${res.status}`);
      const j = (await res.json()) as { success: boolean; result: T; error?: unknown };
      if (!j.success) throw new Error(`Delta ${path} error ${JSON.stringify(j.error)}`);
      return j.result;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

let productCache: { at: number; list: Product[] } | null = null;

export async function getProducts(): Promise<Product[]> {
  if (productCache && Date.now() - productCache.at < 10 * 60_000) return productCache.list;
  type Raw = {
    symbol: string; contract_value: string; tick_size: string; maker_commission_rate: string; taker_commission_rate: string;
    initial_margin: string; maintenance_margin: string; default_leverage: string; state: string; contract_type: string;
    underlying_asset?: { symbol: string }; quoting_asset?: { symbol: string };
  };
  const raw = await getJson<Raw[]>("/products?contract_types=perpetual_futures&states=live");
  const list = raw
    .filter((p) => p.state === "live")
    .map((p) => ({
      symbol: p.symbol,
      contractValue: Number(p.contract_value) || 1,
      tickSize: Number(p.tick_size) || 0.01,
      makerFee: Number(p.maker_commission_rate) || 0.0002,
      takerFee: Number(p.taker_commission_rate) || 0.0005,
      initialMargin: Number(p.initial_margin) || 1,
      maintenanceMargin: Number(p.maintenance_margin) || 0.5,
      maxLeverage: Math.round(100 / (Number(p.initial_margin) || 1)),
      base: p.underlying_asset?.symbol ?? p.symbol.replace(/USDT?$/, ""),
      quote: p.quoting_asset?.symbol ?? "USD",
      contractType: p.contract_type,
    }));
  productCache = { at: Date.now(), list };
  return list;
}

/**
 * Map a TradingView symbol (e.g. "BINANCE:BTCUSDT.P", "BYBIT:ETHUSDT", "COINBASE:SOLUSD", "DELTA:BTCUSD")
 * to a Delta Exchange perpetual. Delta is used as the underlying, officially supported data source
 * because TradingView does not offer a public data API.
 */
export async function mapTradingViewSymbol(input: string): Promise<{ symbol: string; product: Product; tvSymbol: string; note: string }> {
  const tvSymbol = input.trim().toUpperCase();
  const raw = tvSymbol.includes(":") ? tvSymbol.split(":")[1] : tvSymbol;
  const clean = raw.replace(/\.P$/, "").replace(/PERP$/, "").replace(/[^A-Z0-9]/g, "");
  const products = await getProducts();
  const exact = products.find((p) => p.symbol === clean);
  if (exact) return { symbol: exact.symbol, product: exact, tvSymbol, note: "Exact Delta Exchange symbol match." };
  const base = clean.replace(/(USDT|USDC|USD|PERP|BUSD|INR)$/, "");
  const cands = products.filter((p) => p.base === base);
  const pick = cands.find((p) => p.symbol === `${base}USD`) ?? cands.find((p) => p.symbol === `${base}USDT`) ?? cands[0];
  if (!pick) throw new Error(`No Delta Exchange perpetual found for TradingView symbol ${tvSymbol} (base ${base}).`);
  return { symbol: pick.symbol, product: pick, tvSymbol, note: `Mapped by base asset ${base}. Prices may differ slightly from ${tvSymbol}'s venue.` };
}

export async function getCandles(symbol: string, resolution: string, start: number, end: number): Promise<Candle[]> {
  type R = { time: number; open: number; high: number; low: number; close: number; volume: number | null };
  const r = await getJson<R[]>(`/history/candles?resolution=${resolution}&symbol=${encodeURIComponent(symbol)}&start=${start}&end=${end}`);
  return r.map((c) => ({ time: c.time, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: Number(c.volume ?? 0) }));
}

export async function getTicker(symbol: string): Promise<Ticker> {
  type R = { close: number; mark_price: string; oi_contracts?: string; oi?: string; funding_rate?: string; turnover_usd?: number; volume?: number; high?: number; low?: number; time?: string };
  const r = await getJson<R>(`/tickers/${encodeURIComponent(symbol)}`, 8000, 1);
  return {
    close: Number(r.close), mark: Number(r.mark_price ?? r.close), oi: Number(r.oi_contracts ?? r.oi ?? 0),
    funding: Number(r.funding_rate ?? 0), turnoverUsd: Number(r.turnover_usd ?? 0), volume: Number(r.volume ?? 0),
    high: Number(r.high ?? 0), low: Number(r.low ?? 0), ts: r.time ? Date.parse(r.time) : Date.now(),
  };
}

export async function getL2(symbol: string): Promise<L2Book> {
  type R = { buy: { price: string; size: number }[]; sell: { price: string; size: number }[] };
  const r = await getJson<R>(`/l2orderbook/${encodeURIComponent(symbol)}?depth=100`, 8000, 1);
  return {
    buy: r.buy.map((l) => ({ price: Number(l.price), size: Number(l.size) })),
    sell: r.sell.map((l) => ({ price: Number(l.price), size: Number(l.size) })),
    ts: Date.now(),
  };
}

export async function getTrades(symbol: string): Promise<Trade[]> {
  type R = { price: string; size: number; timestamp: number; buyer_role: string };
  const r = await getJson<R[]>(`/trades/${encodeURIComponent(symbol)}`, 8000, 1);
  return r.map((t) => ({ price: Number(t.price), size: Number(t.size), ts: Math.floor(t.timestamp / 1000), side: t.buyer_role === "taker" ? "buy" : "sell" }));
}
