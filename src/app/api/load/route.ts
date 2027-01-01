import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { loadingJobs } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { startLoading } from "@/lib/quant/engine";
import { mapTradingViewSymbol } from "@/lib/quant/delta";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST(req: NextRequest) {
  try {
    const { symbol } = (await req.json()) as { symbol?: string };
    if (!symbol) return NextResponse.json({ error: "symbol required" }, { status: 400 });
    const id = await startLoading(symbol);
    return NextResponse.json({ jobId: id });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  const symbol = req.nextUrl.searchParams.get("symbol");
  try {
    if (id) {
      const [job] = await db.select().from(loadingJobs).where(eq(loadingJobs.id, Number(id)));
      return NextResponse.json({ job: job ?? null });
    }
    if (symbol) {
      const m = await mapTradingViewSymbol(symbol);
      const [job] = await db.select().from(loadingJobs).where(eq(loadingJobs.symbol, m.symbol)).orderBy(desc(loadingJobs.id)).limit(1);
      return NextResponse.json({ job: job ?? null });
    }
    return NextResponse.json({ error: "id or symbol required" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 400 });
  }
}
