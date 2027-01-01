import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { botState, botTrades, botDays, botEvents } from "@/db/schema";
import { getCandles, getProducts, getTicker, type Product } from "@/lib/quant/delta";
import { liveAnalysis, startLoading, store } from "@/lib/quant/engine";
import { evaluateTrade } from "@/lib/quant/risk";
import { coach } from "./coach";
import type { Forecast } from "@/lib/types";
import { applyBar, decideSide, istDay, levels, sanitizeConfig, DEFAULT_CONFIG, type Book, type BotConfig, type Closed, type Position } from "./logic";

/** Simulation only. There is no exchange order code anywhere in this project. */
export const TICK_MS = 30_000;
const RETRAIN_MS = 24 * 3600_000;

interface Runtime { timer: ReturnType<typeof setInterval> | null; busy: boolean; lastTick: number; lastError: string | null; lastAttempt: Map<string, number>; notes: Map<string, string> }
const g = globalThis as typeof globalThis & { __iraBot?: Runtime };
export const runtime: Runtime = g.__iraBot ?? (g.__iraBot = { timer: null, busy: false, lastTick: 0, lastError: null, lastAttempt: new Map(), notes: new Map() });

export function startBotLoop() {
  if (runtime.timer) return;
  runtime.timer = setInterval(() => void tick(), TICK_MS);
  setTimeout(() => void tick(), 3000);
}

export async function getState() {
  const [row] = await db.select().from(botState).where(eq(botState.id, 1));
  if (row) return { ...row, config: sanitizeConfig(row.config as BotConfig) };
  await db.insert(botState).values({ id: 1, config: DEFAULT_CONFIG }).onConflictDoNothing();
  return getState();
}

export const logEvent = (runId: number, message: string) => db.insert(botEvents).values({ runId, message });

type TradeRow = typeof botTrades.$inferSelect;

/** Manage SL / TP / time exit. Replays missed 1m candles, so exits stay correct after a restart. */
async function manage(t: TradeRow, nowMs: number) {
  const p: Position = { ...t, openedAtMs: t.openedAt.getTime() };
  const nowSec = Math.floor(nowMs / 1000);
  let cursor = t.checkedUntil;
  let closed: Closed | null = null;
  while (!closed && cursor + 60 <= nowSec) {
    const end = Math.min(nowSec, cursor + 3000 * 60);
    const bars = (await getCandles(t.symbol, "1m", cursor, end)).filter((c) => c.time >= cursor && c.time + 60 <= nowSec).sort((a, b) => a.time - b.time);
    for (const bar of bars) { closed = applyBar(p, bar); cursor = bar.time + 60; if (closed) break; }
    if (!bars.length) { if (end >= nowSec) break; cursor = end; }
  }
  if (!closed) {
    const price = (await getTicker(t.symbol)).close;
    closed = applyBar(p, { time: nowSec, open: price, high: price, low: price, close: price });
  }
  await db.update(botTrades).set({
    stop: p.stop, tp1Hit: p.tp1Hit, openQty: p.openQty, grossPnl: p.grossPnl, fees: p.fees, checkedUntil: cursor,
    ...(closed ? { status: "closed", exitPrice: closed.exitPrice, exitReason: closed.exitReason, netPnl: closed.netPnl, closedAt: new Date(closed.closedAtMs) } : {}),
  }).where(and(eq(botTrades.id, t.id), eq(botTrades.status, "open")));
  if (closed) await logEvent(t.runId, `${t.book} #${t.id} ${t.symbol} closed: ${closed.exitReason}, net ${closed.netPnl >= 0 ? "+" : ""}$${closed.netPnl.toFixed(2)}`);
}

function ensureModel(symbol: string) {
  const dep = store.deployed.get(symbol);
  const needs = !dep || Date.now() - dep.trainedAt > RETRAIN_MS;
  if (needs && !store.running.has(symbol) && Date.now() - (runtime.lastAttempt.get(symbol) ?? 0) > 10 * 60_000) {
    runtime.lastAttempt.set(symbol, Date.now());
    void startLoading(symbol).catch((e) => { runtime.lastError = String(e); });
  }
  return !!dep;
}

async function tryEntries(runId: number, cfg: BotConfig, product: Product, symbol: string) {
  if (!ensureModel(symbol)) { runtime.notes.set(symbol, "Training model (30-day loading)…"); return; }
  const a = await liveAnalysis(symbol);
  if (a.status.stale || !a.liquidity || !a.price) { runtime.notes.set(symbol, "Waiting: market data stale or order book missing"); return; }
  const forecasts = a.forecasts as Forecast[];
  const practice = forecasts.find((f) => f.horizonMin === 15) ?? null;
  if (!practice) return;
  const notes: string[] = [];

  for (const book of ["strict", "practice"] as Book[]) {
    const signal = decideSide(book, forecasts, practice, a.regime?.direction ?? null, a.flow?.imbalance ?? null);
    if (!signal) { notes.push(`${book}: WAIT`); continue; }
    const rows = await db.select().from(botTrades).where(and(eq(botTrades.runId, runId), eq(botTrades.book, book)));
    const now = Date.now(), today = istDay(now);
    const open = rows.filter((r) => r.status === "open");
    if (open.some((r) => r.symbol === symbol)) { notes.push(`${book}: in trade`); continue; }
    const todayNet = rows.filter((r) => r.closedAt && istDay(r.closedAt.getTime()) === today).reduce((s, r) => s + (r.netPnl ?? 0), 0);
    const equity = cfg.startEquity + rows.reduce((s, r) => s + (r.netPnl ?? 0), 0);
    const dayStart = equity - todayNet;
    // worst case of positions still open counts against today's limit
    const openRisk = open.reduce((s, r) => s + (r.tp1Hit ? 0 : r.riskUsd), 0);
    const limit = dayStart * (cfg.dailyLossPct / 100);
    if (-todayNet + openRisk + equity * (cfg.riskPct / 100) > limit + 0.01) { notes.push(`${book}: daily loss limit protection`); continue; }
    if (rows.filter((r) => istDay(r.openedAt.getTime()) === today).length >= cfg.maxTradesPerDay) { notes.push(`${book}: max trades for today`); continue; }
    if (open.length >= cfg.maxOpen) { notes.push(`${book}: max open positions`); continue; }
    const last = rows.filter((r) => r.symbol === symbol && r.closedAt).sort((x, y) => y.closedAt!.getTime() - x.closedAt!.getTime())[0];
    if (last && now - last.closedAt!.getTime() < cfg.cooldownMin * 60_000) { notes.push(`${book}: cooldown`); continue; }

    const entry = signal.side === "long" ? a.liquidity.ask : a.liquidity.bid;
    const costRet = 2 * product.takerFee + a.liquidity.spread / a.liquidity.mid;
    const L = levels(signal.side, entry, practice.expectedVolPct, costRet);
    const lesson = coach(rows, symbol, signal.side);
    if (lesson) { notes.push(`${book}: ${lesson}`); continue; }
    const size = evaluateTrade({
      side: signal.side, equity, riskPct: cfg.riskPct, maxCapitalPct: 90 / cfg.maxOpen, leverage: Math.min(cfg.leverage, product.maxLeverage), entry,
      stop: L.stop, target1: L.tp1, target2: L.tp2, contractValue: product.contractValue, takerFee: product.takerFee,
      maintenanceMarginPct: product.maintenanceMargin, fundingRate: 0, holdHours: 0, expectedVolPct: practice.expectedVolPct, dataQualityOk: true, minRR: 0, maxSlippagePct: 1,
    });
    const liqUnsafe = signal.side === "long" ? size.liquidationPrice >= L.stop : size.liquidationPrice <= L.stop;
    if (size.contracts < 1 || liqUnsafe) { notes.push(`${book}: size/leverage unsafe`); continue; }

    const fee = entry * size.qty * product.takerFee;
    const [t] = await db.insert(botTrades).values({
      runId, book, symbol, side: signal.side, entry, stop: L.stop, initialStop: L.stop, tp1: L.tp1, tp2: L.tp2, qty: size.qty, openQty: size.qty,
      riskUsd: size.lossAtStop, feeRate: product.takerFee, fees: fee, entryReason: signal.reason, maxHoldMin: cfg.maxHoldMin,
      checkedUntil: (Math.floor(now / 60_000) + 1) * 60, openedAt: new Date(now),
    }).onConflictDoNothing().returning();
    if (t) await logEvent(runId, `${book} #${t.id} ${signal.side === "long" ? "BUY" : "SELL"} ${symbol} @ ${entry} · SL ${L.stop.toPrecision(6)} · TP1 ${L.tp1.toPrecision(6)} · TP2 ${L.tp2.toPrecision(6)} · ${signal.reason}`);
    notes.push(`${book}: opened ${signal.side}`);
  }
  runtime.notes.set(symbol, notes.join(" · "));
}

export async function tick() {
  if (runtime.busy) return;
  runtime.busy = true;
  try {
    const state = await getState();
    let failed: string | null = null;
    // Exits are managed even when the bot is stopped, so no position is left without its SL.
    const open = await db.select().from(botTrades).where(eq(botTrades.status, "open")).orderBy(desc(botTrades.id));
    for (const t of open) await manage(t, Date.now()).catch((e) => { failed = `${t.symbol}: ${String(e)}`; });
    if (state.enabled) {
      const products = await getProducts();
      for (const symbol of state.config.symbols) {
        // stop may have been pressed while earlier symbols were processing
        if (!(await getState()).enabled) break;
        const product = products.find((p) => p.symbol === symbol);
        if (product) await tryEntries(state.runId, state.config, product, symbol).catch((e) => { failed = `${symbol}: ${String(e)}`; });
      }
      await db.insert(botDays).values({ runId: state.runId, day: istDay(Date.now()), ticks: 1 })
        .onConflictDoUpdate({ target: [botDays.runId, botDays.day], set: { ticks: sql`${botDays.ticks} + 1` } });
    }
    runtime.lastTick = Date.now();
    runtime.lastError = failed;
  } catch (e) {
    runtime.lastError = String((e as Error).message ?? e);
  } finally {
    runtime.busy = false;
  }
}
