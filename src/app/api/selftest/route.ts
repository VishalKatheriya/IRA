import { NextResponse } from "next/server";
import { runSelfTests } from "@/lib/quant/selftest";

export const dynamic = "force-dynamic";

export async function GET() {
  const r = runSelfTests();
  return NextResponse.json(r, { status: r.passed === r.total ? 200 : 500 });
}
