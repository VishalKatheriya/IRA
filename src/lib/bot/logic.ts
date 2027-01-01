/** Pure bot rules (no database, no network) so they can be unit-tested. */

export type Book = "strict" | "practice";
export interface BotConfig {
  symbols: string[];
  startEquity: number;
  riskPct: number;        // % of equity lost if stop-loss is hit
  dailyLossPct: number;   // stop opening trades for the day after this loss
  maxTradesPerDay: number; // per book
  maxOpen: number;        // per book
  leverage: number;
  cooldownMin: number;
  maxHoldMin: number;
}
export const DEFAULT_CONFIG: BotConfig = {
  symbols: ["BTCUSD", "ETHUSD", "SOLUSD", "EDENUSD"], startEquity: 1000, riskPct: 1, dailyLossPct: 3,
  maxTradesPerDay: 8, maxOpen: 3, leverage: 10, cooldownMin: 30, maxHoldMin: 120,
};

const num = (v: unknown, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Math.min(hi, Math.max(lo, Number(v))) : d);
export function sanitizeConfig(c: Partial<BotConfig>): BotConfig {
  const d = DEFAULT_CONFIG;
  const symbols = [...new Set((c.symbols ?? d.symbols).map((s) => String(s).trim().toUpperCase()).filter(Boolean))].slice(0, 5);
  return {
    symbols: symbols.length ? symbols : d.symbols,
    startEquity: num(c.startEquity, d.startEquity, 20, 10_000_000),
    riskPct: num(c.riskPct, d.riskPct, 0.1, 3),
    dailyLossPct: num(c.dailyLossPct, d.dailyLossPct, 0.5, 15),
    maxTradesPerDay: Math.round(num(c.maxTradesPerDay, d.maxTradesPerDay, 1, 50)),
    maxOpen: Math.round(num(c.maxOpen, d.maxOpen, 1, 5)),
    leverage: 20, // capped again by each contract's own maximum
    cooldownMin: num(c.cooldownMin, d.cooldownMin, 1, 1440),
    maxHoldMin: num(c.maxHoldMin, d.maxHoldMin, 5, 1440),
  };
}

/** Journal days use Indian Standard Time (UTC+5:30). */
export const IST_MS = 330 * 60_000;
export const istDay = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);

export interface SignalInput { probUp: number; tradeable: boolean }
/**
 * strict   : only forecasts with a validated edge after fees.
 * practice : model direction plus at least one confirmation (trend or order flow). No proven edge.
 */
export function decideSide(book: Book, strictForecasts: SignalInput[], practice: SignalInput | null, regime: string | null, flowImbalance: number | null):
  { side: "long" | "short"; probUp: number; reason: string } | null {
  if (book === "strict") {
    const f = strictForecasts.find((x) => x.tradeable);
    if (!f) return null;
    return { side: f.probUp >= 0.5 ? "long" : "short", probUp: f.probUp, reason: "Validated edge after fees" };
  }
  if (!practice || Math.abs(practice.probUp - 0.5) < 0.01) return null;
  const long = practice.probUp > 0.5;
  const trend = regime === (long ? "Bullish" : "Bearish");
  const flow = flowImbalance != null && (long ? flowImbalance > 0.1 : flowImbalance < -0.1);
  if (!trend && !flow) return null;
  return { side: long ? "long" : "short", probUp: practice.probUp, reason: `Model ${(long ? practice.probUp : 1 - practice.probUp) * 100 | 0}% ${long ? "up" : "down"} + ${[trend && "trend", flow && "order flow"].filter(Boolean).join(" + ")}` };
}

/** Stop from forecast volatility (never tighter than 3x trading cost); TP1 = 1.5R, TP2 = 2.5R. */
export function levels(side: "long" | "short", entry: number, volPct: number, costRet: number) {
  const dir = side === "long" ? 1 : -1;
  const dist = entry * Math.min(0.03, Math.max((1.2 * volPct) / 100, 3 * costRet));
  return { stop: entry - dir * dist, tp1: entry + dir * 1.5 * dist, tp2: entry + dir * 2.5 * dist };
}

export interface Position {
  side: string; entry: number; stop: number; tp1: number; tp2: number; qty: number; openQty: number;
  tp1Hit: boolean; grossPnl: number; fees: number; feeRate: number; openedAtMs: number; maxHoldMin: number;
}
export interface Bar { time: number; open: number; high: number; low: number; close: number }
export interface Closed { exitPrice: number; exitReason: string; netPnl: number; closedAtMs: number }
export const STOP_SLIPPAGE = 0.0002;

function fill(p: Position, price: number, qty: number) {
  const dir = p.side === "long" ? 1 : -1;
  p.grossPnl += dir * (price - p.entry) * qty;
  p.fees += price * qty * p.feeRate;
  p.openQty -= qty;
}
function done(p: Position, price: number, reason: string, atMs: number): Closed {
  fill(p, price, p.openQty);
  p.openQty = 0;
  return { exitPrice: price, exitReason: reason, netPnl: p.grossPnl - p.fees, closedAtMs: atMs };
}

/**
 * Apply one bar (or a single live price) to a position. Mutates `p`; returns the result if closed.
 * Conservative: if a bar touches both stop and target, the stop is assumed first.
 * At TP1 half is booked and the stop moves to break-even.
 */
export function applyBar(p: Position, b: Bar): Closed | null {
  const long = p.side === "long";
  const atMs = b.time * 1000;
  if (atMs - p.openedAtMs >= p.maxHoldMin * 60_000) return done(p, b.open, "Time exit", atMs);
  const stopHit = long ? b.low <= p.stop : b.high >= p.stop;
  if (stopHit) {
    const raw = long ? Math.min(p.stop, b.open) : Math.max(p.stop, b.open); // gap through stop fills worse
    return done(p, raw * (long ? 1 - STOP_SLIPPAGE : 1 + STOP_SLIPPAGE), p.tp1Hit ? "Break-even stop (after TP1)" : "Stop-loss", atMs);
  }
  if (long ? b.high >= p.tp2 : b.low <= p.tp2) {
    if (!p.tp1Hit) { fill(p, p.tp1, p.qty / 2); p.tp1Hit = true; }
    return done(p, p.tp2, "Target 2", atMs);
  }
  if (!p.tp1Hit && (long ? b.high >= p.tp1 : b.low <= p.tp1)) {
    fill(p, p.tp1, p.qty / 2);
    p.tp1Hit = true;
    p.stop = p.entry;
  }
  return null;
}

export interface JournalTrade { netPnl: number | null; grossPnl: number; fees: number; status: string; exitReason: string | null; closedAtMs: number | null; riskUsd: number }
export interface DayRow {
  day: string; trades: number; wins: number; losses: number; stops: number; targets: number; gross: number; fees: number; net: number;
  startEquity: number; endEquity: number; returnPct: number; maxDrawdown: number; best: number; worst: number;
}
/** Day-by-day journal. A trade's P&L belongs to the day it closed. */
export function buildJournal(trades: JournalTrade[], startEquity: number, firstDayMs: number | null, nowMs: number): DayRow[] {
  const closed = trades.filter((t) => t.status === "closed" && t.closedAtMs != null).sort((a, b) => a.closedAtMs! - b.closedAtMs!);
  if (firstDayMs == null && !closed.length) return [];
  const first = Math.min(firstDayMs ?? Infinity, closed[0]?.closedAtMs ?? Infinity);
  const out: DayRow[] = [];
  let equity = startEquity;
  for (let ms = first; istDay(ms) <= istDay(nowMs); ms += 86_400_000) {
    const day = istDay(ms);
    const ts = closed.filter((t) => istDay(t.closedAtMs!) === day);
    let cum = 0, peak = 0, dd = 0;
    for (const t of ts) { cum += t.netPnl ?? 0; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
    const nets = ts.map((t) => t.netPnl ?? 0);
    out.push({
      day, trades: ts.length, wins: nets.filter((v) => v > 0).length, losses: nets.filter((v) => v <= 0).length,
      stops: ts.filter((t) => t.exitReason === "Stop-loss").length, targets: ts.filter((t) => t.exitReason === "Target 2" || t.exitReason?.includes("after TP1")).length,
      gross: ts.reduce((s, t) => s + t.grossPnl, 0), fees: ts.reduce((s, t) => s + t.fees, 0), net: cum,
      startEquity: equity, endEquity: equity + cum, returnPct: equity ? (cum / equity) * 100 : 0, maxDrawdown: dd,
      best: nets.length ? Math.max(...nets) : 0, worst: nets.length ? Math.min(...nets) : 0,
    });
    equity += cum;
  }
  return out;
}
