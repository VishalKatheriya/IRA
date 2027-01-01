import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { webhookSignals } from "@/db/schema";
import { desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Official TradingView alert webhook ingestion. Configure a Pine Script alert with this URL.
 * If IRA_WEBHOOK_TOKEN is set, the JSON payload must contain {"token": "<value>"}.
 * Signals are stored for research only — they never trigger orders.
 */
export async function POST(req: NextRequest) {
  const text = await req.text();
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(text); } catch { payload = { message: text.slice(0, 2000) }; }
  const token = process.env.IRA_WEBHOOK_TOKEN;
  if (token && payload.token !== token) return NextResponse.json({ error: "invalid token" }, { status: 401 });
  delete payload.token;
  const symbol = typeof payload.ticker === "string" ? payload.ticker : typeof payload.symbol === "string" ? payload.symbol : null;
  const [row] = await db.insert(webhookSignals).values({ symbol, payload }).returning();
  return NextResponse.json({ ok: true, id: row.id });
}

export async function GET() {
  const rows = await db.select().from(webhookSignals).orderBy(desc(webhookSignals.id)).limit(50);
  return NextResponse.json({ signals: rows });
}
