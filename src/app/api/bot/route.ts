import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { botState, botTrades, botDays, botEvents } from "@/db/schema";
import { getTicker, getProducts } from "@/lib/quant/delta";
import { getState, logEvent, runtime, startBotLoop, tick, TICK_MS } from "@/lib/bot/runner";
import { buildJournal, istDay, sanitizeConfig, IST_MS, type BotConfig } from "@/lib/bot/logic";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    startBotLoop();
    const state = await getState();
    const runId = Number(req.nextUrl.searchParams.get("run")) || state.runId;
    const rows = await db.select().from(botTrades).where(eq(botTrades.runId, runId)).orderBy(desc(botTrades.id));

    if (req.nextUrl.searchParams.get("format") === "csv") {
      const head = "id,mode,symbol,side,opened_IST,closed_IST,entry,stop_loss,tp1,tp2,exit,exit_reason,qty,gross_pnl,fees,net_pnl,reason";
      const ist = (d: Date | null) => (d ? new Date(d.getTime() + IST_MS).toISOString().slice(0, 19).replace("T", " ") : "");
      const body = [...rows].reverse().map((t) => [t.id, t.book, t.symbol, t.side, ist(t.openedAt), ist(t.closedAt), t.entry, t.initialStop, t.tp1, t.tp2, t.exitPrice ?? "", t.exitReason ?? "", t.qty, t.grossPnl.toFixed(4), t.fees.toFixed(4), t.netPnl?.toFixed(4) ?? "", `"${t.entryReason}"`].join(","));
      return new Response([head, ...body].join("\n"), { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename="ira-run-${runId}.csv"` } });
    }

    const prices: Record<string, number> = {};
    await Promise.all([...new Set(rows.filter((r) => r.status === "open").map((r) => r.symbol))].map(async (s) => {
      const t = await getTicker(s).catch(() => null);
      if (t) prices[s] = t.close;
    }));
    const days = await db.select().from(botDays).where(eq(botDays.runId, runId));
    const now = Date.now();
    const started = runId === state.runId ? state.startedAt?.getTime() ?? null : null;
    const trades = rows.map((t) => {
      const mark = t.status === "open" ? prices[t.symbol] ?? null : null;
      const unrealized = mark == null ? null : (t.side === "long" ? 1 : -1) * (mark - t.entry) * t.openQty + t.grossPnl - t.fees;
      return { ...t, mark, unrealized };
    });
    const books = (["strict", "practice"] as const).map((book) => {
      const mine = trades.filter((t) => t.book === book);
      const journal = buildJournal(mine.map((t) => ({ ...t, closedAtMs: t.closedAt?.getTime() ?? null })), state.config.startEquity, started, now);
      const closed = mine.filter((t) => t.status === "closed");
      let eqv = state.config.startEquity, peak = eqv, dd = 0;
      for (const t of [...closed].sort((a, b) => a.closedAt!.getTime() - b.closedAt!.getTime())) { eqv += t.netPnl ?? 0; peak = Math.max(peak, eqv); dd = Math.max(dd, ((peak - eqv) / peak) * 100); }
      return {
        book, journal, equity: eqv, net: eqv - state.config.startEquity, unrealized: mine.reduce((s, t) => s + (t.unrealized ?? 0), 0),
        today: journal.find((d) => d.day === istDay(now))?.net ?? 0, closed: closed.length,
        winRate: closed.length ? closed.filter((t) => (t.netPnl ?? 0) > 0).length / closed.length : null,
        fees: closed.reduce((s, t) => s + t.fees, 0), maxDrawdownPct: dd,
      };
    });
    // How much of each day the bot was actually running
    const uptime = Object.fromEntries(days.map((d) => {
      const dayStart = Date.parse(`${d.day}T00:00:00Z`) - IST_MS;
      const span = Math.min(now, dayStart + 86_400_000) - Math.max(dayStart, started ?? dayStart);
      return [d.day, span > 0 ? Math.min(100, (d.ticks * TICK_MS * 100) / span) : 100];
    }));
    const events = await db.select().from(botEvents).where(eq(botEvents.runId, runId)).orderBy(desc(botEvents.id)).limit(40);
    return NextResponse.json({
      enabled: state.enabled, runId, currentRun: state.runId, config: state.config, startedAt: state.startedAt, lastTick: runtime.lastTick || null,
      lastError: runtime.lastError, notes: Object.fromEntries(runtime.notes), books, trades: trades.slice(0, 300), uptime, events,
    });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 500 });
  }
}

/** actions: start | stop | new-run | tick (tick can also be called by an external uptime pinger). */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string; config?: Partial<BotConfig> };
    const state = await getState();
    startBotLoop();
    if (body.action === "start") {
      const hasTrades = (await db.select({ id: botTrades.id }).from(botTrades).where(eq(botTrades.runId, state.runId)).limit(1)).length > 0;
      // Settings are locked once a run has trades, so the journal stays comparable.
      const config = hasTrades ? state.config : sanitizeConfig({ ...state.config, ...body.config });
      const known = new Set((await getProducts()).map((p) => p.symbol));
      const bad = config.symbols.filter((s) => !known.has(s));
      if (bad.length) return NextResponse.json({ error: `Unknown Delta symbol: ${bad.join(", ")}` }, { status: 400 });
      await db.update(botState).set({ enabled: true, config, startedAt: state.startedAt ?? new Date() }).where(eq(botState.id, 1));
      await logEvent(state.runId, `Bot started · ${config.symbols.join(", ")} · risk ${config.riskPct}% · daily loss limit ${config.dailyLossPct}%`);
      void tick();
    } else if (body.action === "stop") {
      await db.update(botState).set({ enabled: false }).where(eq(botState.id, 1));
      await logEvent(state.runId, "Bot stopped. Open trades keep their SL/TP.");
    } else if (body.action === "new-run") {
      const open = await db.select({ id: botTrades.id }).from(botTrades).where(and(eq(botTrades.runId, state.runId), eq(botTrades.status, "open")));
      if (state.enabled || open.length) return NextResponse.json({ error: "Stop the bot and wait for open trades to close first." }, { status: 400 });
      await db.update(botState).set({ runId: state.runId + 1, startedAt: null }).where(eq(botState.id, 1));
    } else if (body.action === "tick") {
      await tick();
    } else return NextResponse.json({ error: "unknown action" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 500 });
  }
}
