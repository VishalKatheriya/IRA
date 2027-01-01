/** Learns from the bot's own closed trades. It filters entries; it never edits code or raises risk. */
const MIN_TRADES = 20;
const EXPLORE = 0.1; // still take 1 in 10 blocked setups, so a setup can recover

export function coach(rows: { symbol: string; side: string; netPnl: number | null; riskUsd: number; closedAt: Date | null }[], symbol: string, side: string, rand = Math.random()): string | null {
  const r = rows.filter((t) => t.closedAt && t.symbol === symbol && t.side === side && t.riskUsd > 0)
    .sort((a, b) => a.closedAt!.getTime() - b.closedAt!.getTime()).slice(-50).map((t) => (t.netPnl ?? 0) / t.riskUsd);
  if (r.length < MIN_TRADES) return null;
  const avg = r.reduce((s, x) => s + x, 0) / r.length;
  const se = Math.sqrt(r.reduce((s, x) => s + (x - avg) ** 2, 0) / (r.length - 1) / r.length);
  if (avg + se >= 0 || rand < EXPLORE) return null;
  return `learned to skip ${side} (last ${r.length} trades averaged ${avg.toFixed(2)}R)`;
}
