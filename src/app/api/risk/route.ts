import { NextRequest, NextResponse } from "next/server";
import { mapTradingViewSymbol, getTicker } from "@/lib/quant/delta";
import { currentSlippageFn } from "@/lib/quant/engine";
import { evaluateTrade } from "@/lib/quant/risk";
import { db } from "@/db";
import { instrumentProfiles } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

interface Body {
  symbol: string; side: "long" | "short"; equity: number; riskPct: number; maxCapitalPct: number; leverage: number;
  entry?: number | null; stop?: number | null; target1?: number | null; target2?: number | null; holdHours?: number;
  minRR?: number; maxSlippagePct?: number;
  forecast?: { probUp: number; expectedRetPct: number; lowerPct: number; upperPct: number; deployable: boolean; expectedVolPct: number } | null;
  inRange?: boolean;
}

export async function POST(req: NextRequest) {
  try {
    const b = (await req.json()) as Body;
    if (!b.symbol || !(b.equity > 0) || !(b.riskPct > 0) || !(b.leverage >= 1)) return NextResponse.json({ error: "symbol, equity>0, riskPct>0, leverage>=1 required" }, { status: 400 });
    if (b.riskPct > 10) return NextResponse.json({ error: "riskPct above 10% per trade is refused by policy." }, { status: 400 });
    const m = await mapTradingViewSymbol(b.symbol);
    const t = await getTicker(m.symbol).catch(() => null);
    const entry = b.entry && b.entry > 0 ? b.entry : t?.close ?? 0;
    if (!entry) return NextResponse.json({ error: "No price available" }, { status: 502 });
    const slip = await currentSlippageFn(m.symbol, m.product.contractValue);
    const [row] = await db.select().from(instrumentProfiles).where(eq(instrumentProfiles.symbol, m.symbol));
    const dq = (row?.profile as { dataQualityPass?: boolean } | undefined)?.dataQualityPass ?? false;
    const lev = Math.min(b.leverage, m.product.maxLeverage);
    const result = evaluateTrade({
      side: b.side, equity: b.equity, riskPct: b.riskPct, maxCapitalPct: b.maxCapitalPct || 25, leverage: lev, entry,
      stop: b.stop || null, target1: b.target1 || null, target2: b.target2 || null, contractValue: m.product.contractValue,
      takerFee: m.product.takerFee, maintenanceMarginPct: m.product.maintenanceMargin, fundingRate: (t?.funding ?? 0) / 100,
      holdHours: b.holdHours ?? 1, slippageFn: slip, expectedVolPct: b.forecast?.expectedVolPct ?? 0.3,
      forecast: b.forecast ? { ...b.forecast, inRange: b.inRange ?? true } : null, dataQualityOk: dq,
      minRR: b.minRR ?? 1.5, maxSlippagePct: b.maxSlippagePct ?? 0.1,
    });
    return NextResponse.json({ ...result, leverageUsed: lev, maxLeverage: m.product.maxLeverage, symbol: m.symbol, takerFee: m.product.takerFee, fundingRatePct: t?.funding ?? 0 });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}
