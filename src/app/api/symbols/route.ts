import { NextResponse } from "next/server";
import { getProducts } from "@/lib/quant/delta";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const p = await getProducts();
    return NextResponse.json({ symbols: p.map((x) => ({ symbol: x.symbol, base: x.base, quote: x.quote })) });
  } catch (e) {
    return NextResponse.json({ symbols: [], error: String(e) }, { status: 502 });
  }
}
