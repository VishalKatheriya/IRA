import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { instrumentProfiles } from "@/db/schema";
import { eq } from "drizzle-orm";
import { mapTradingViewSymbol } from "@/lib/quant/delta";
import { store } from "@/lib/quant/engine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol");
  if (!symbol) return NextResponse.json({ error: "symbol required" }, { status: 400 });
  try {
    const m = await mapTradingViewSymbol(symbol);
    const [row] = await db.select().from(instrumentProfiles).where(eq(instrumentProfiles.symbol, m.symbol));
    return NextResponse.json({ symbol: m.symbol, profile: row?.profile ?? null, modelLoaded: store.deployed.has(m.symbol), updatedAt: row?.updatedAt ?? null });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}
