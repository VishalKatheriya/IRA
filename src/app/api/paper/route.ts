import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { paperTrades } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getTicker, mapTradingViewSymbol } from "@/lib/quant/delta";

export const dynamic = "force-dynamic";

/** Paper trading only. This project contains no order-placement code. */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol");
  try {
    const sym = symbol ? (await mapTradingViewSymbol(symbol)).symbol : null;
    const open = await db.select().from(paperTrades).where(sym ? and(eq(paperTrades.status, "open"), eq(paperTrades.symbol, sym)) : eq(paperTrades.status, "open"));
    // mark-to-market & auto-resolve stops/targets using last price
    const prices = new Map<string, number>();
    for (const t of open) {
      if (!prices.has(t.symbol)) { const tk = await getTicker(t.symbol).catch(() => null); if (tk) prices.set(t.symbol, tk.close); }
      const p = prices.get(t.symbol); if (!p) continue;
      const dir = t.side === "long" ? 1 : -1;
      const hitStop = dir === 1 ? p <= t.stop : p >= t.stop;
      const hitT2 = dir === 1 ? p >= t.target2 : p <= t.target2;
      if (hitStop || hitT2) {
        const exit = hitStop ? t.stop : t.target2;
        await db.update(paperTrades).set({ status: hitStop ? "stopped" : "target2", exitPrice: exit, pnl: dir * (exit - t.entry) * t.qty - t.fees, closedAt: new Date() }).where(eq(paperTrades.id, t.id));
      }
    }
    const rows = await db.select().from(paperTrades).where(sym ? eq(paperTrades.symbol, sym) : undefined).orderBy(desc(paperTrades.id)).limit(100);
    const withMtm = rows.map((t) => { const p = prices.get(t.symbol); const dir = t.side === "long" ? 1 : -1; return { ...t, mark: p ?? null, unrealized: t.status === "open" && p ? dir * (p - t.entry) * t.qty - t.fees : null }; });
    const closed = rows.filter((r) => r.pnl != null);
    const summary = { trades: closed.length, netPnl: closed.reduce((s, r) => s + (r.pnl ?? 0), 0), winRate: closed.length ? closed.filter((r) => (r.pnl ?? 0) > 0).length / closed.length : null };
    return NextResponse.json({ trades: withMtm, summary });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const b = (await req.json()) as { symbol: string; side: string; entry: number; stop: number; target1: number; target2: number; qty: number; fees: number };
  if (!b.symbol || !["long", "short"].includes(b.side) || !(b.qty > 0)) return NextResponse.json({ error: "invalid paper trade" }, { status: 400 });
  const m = await mapTradingViewSymbol(b.symbol);
  const [row] = await db.insert(paperTrades).values({ symbol: m.symbol, side: b.side, entry: b.entry, stop: b.stop, target1: b.target1, target2: b.target2, qty: b.qty, fees: b.fees ?? 0 }).returning();
  return NextResponse.json({ trade: row });
}

export async function PATCH(req: NextRequest) {
  const { id } = (await req.json()) as { id: number };
  const [t] = await db.select().from(paperTrades).where(eq(paperTrades.id, id));
  if (!t || t.status !== "open") return NextResponse.json({ error: "not open" }, { status: 400 });
  const tk = await getTicker(t.symbol);
  const dir = t.side === "long" ? 1 : -1;
  await db.update(paperTrades).set({ status: "closed", exitPrice: tk.close, pnl: dir * (tk.close - t.entry) * t.qty - t.fees, closedAt: new Date() }).where(eq(paperTrades.id, id));
  return NextResponse.json({ ok: true });
}
