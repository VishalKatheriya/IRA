"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Card, Stat, fmtPrice, fmtUsd, pct } from "@/components/ui";
import type { BotConfig, DayRow } from "@/lib/bot/logic";

interface Trade {
  id: number; book: string; symbol: string; side: string; entry: number; stop: number; initialStop: number; tp1: number; tp2: number; tp1Hit: boolean;
  status: string; exitPrice: number | null; exitReason: string | null; netPnl: number | null; fees: number; riskUsd: number; entryReason: string;
  openedAt: string; closedAt: string | null; mark: number | null; unrealized: number | null;
}
interface BookData { book: "strict" | "practice"; journal: DayRow[]; equity: number; net: number; unrealized: number; today: number; closed: number; winRate: number | null; fees: number; maxDrawdownPct: number }
interface BotData {
  enabled: boolean; runId: number; currentRun: number; config: BotConfig; startedAt: string | null; lastTick: number | null; lastError: string | null;
  notes: Record<string, string>; books: BookData[]; trades: Trade[]; uptime: Record<string, number>; events: { id: number; at: string; message: string }[];
}

const NAMES = { strict: "Strict mode", practice: "Practice mode" };
const tone = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : undefined);
const color = (v: number) => (v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "text-slate-400");
const time = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export default function BotPage() {
  const [d, setD] = useState<BotData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<number | null>(null);
  const [form, setForm] = useState({ symbols: "BTCUSD, ETHUSD, SOLUSD", startEquity: "1000", riskPct: "1", dailyLossPct: "3", maxTradesPerDay: "8" });
  const [book, setBook] = useState<"strict" | "practice">("practice");

  const load = useCallback(async () => {
    const r = await fetch(`/api/bot${run ? `?run=${run}` : ""}`).then((x) => x.json()).catch(() => ({ error: "Server not reachable" }));
    if (r.error) setErr(r.error); else { setErr(null); setD(r); }
  }, [run]);
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);

  const act = async (action: string) => {
    setBusy(true);
    const config = { symbols: form.symbols.split(",").map((s) => s.trim()).filter(Boolean), startEquity: Number(form.startEquity), riskPct: Number(form.riskPct), dailyLossPct: Number(form.dailyLossPct), maxTradesPerDay: Number(form.maxTradesPerDay) };
    const r = await fetch("/api/bot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, config }) }).then((x) => x.json()).catch(() => ({ error: "Server not reachable" }));
    await load();
    if (r.error) setErr(r.error);
    setBusy(false);
  };

  const alive = d?.lastTick != null && Date.now() - d.lastTick < 180_000;
  const locked = !!d && (d.enabled || d.trades.length > 0);
  const open = d?.trades.filter((t) => t.status === "open") ?? [];
  const closed = d?.trades.filter((t) => t.status === "closed" && t.book === book) ?? [];
  const current = d?.books.find((b) => b.book === book);

  return (
    <main className="min-h-screen space-y-3 p-3 md:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/" className="font-semibold text-sky-400">IRA</Link>
        <h1 className="text-xl font-bold text-white">Auto Paper Trading Bot</h1>
        <Badge tone="violet">Practice money only</Badge>
        {d && <Badge tone={d.enabled ? (alive ? "green" : "amber") : "slate"}>{d.enabled ? (alive ? "RUNNING" : "STARTING…") : "STOPPED"}</Badge>}
        {d?.lastTick && <span className="text-[11px] text-slate-500">last check {new Date(d.lastTick).toLocaleTimeString()}</span>}
        <Link href="/terminal" className="ml-auto text-xs text-sky-400 underline">Open chart terminal</Link>
      </div>

      {err && <div className="rounded border border-rose-800 bg-rose-950/40 p-2 text-xs text-rose-300">{err}</div>}
      {d?.lastError && <div className="rounded border border-amber-800 bg-amber-950/30 p-2 text-xs text-amber-300">Bot warning: {d.lastError} (it retries automatically)</div>}

      <Card title="Control">
        <div className="grid gap-2 sm:grid-cols-6">
          {([["symbols", "Coins (max 5)"], ["startEquity", "Practice money $"], ["riskPct", "Risk per trade %"], ["dailyLossPct", "Daily loss limit %"], ["maxTradesPerDay", "Max trades/day"]] as const).map(([k, label]) => (
            <label key={k} className={`text-[10px] text-slate-500 ${k === "symbols" ? "sm:col-span-2" : ""}`}>{label}
              <input disabled={locked} value={locked && d ? (k === "symbols" ? d.config.symbols.join(", ") : String(d.config[k])) : form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100 disabled:opacity-60" />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {d?.enabled
            ? <button disabled={busy} onClick={() => act("stop")} className="rounded bg-rose-600 px-5 py-2 text-sm font-semibold text-white">■ Stop bot</button>
            : <button disabled={busy || !d} onClick={() => act("start")} className="rounded bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">▶ Start auto trading</button>}
          {d && !d.enabled && d.trades.length > 0 && d.runId === d.currentRun && <button disabled={busy} onClick={() => act("new-run")} className="rounded bg-slate-800 px-3 py-2 text-xs">Start a fresh test (old records are kept)</button>}
          {d && <a href={`/api/bot?format=csv&run=${d.runId}`} className="rounded bg-slate-800 px-3 py-2 text-xs">⬇ Download all trades (CSV)</a>}
          {d && d.currentRun > 1 && (
            <select value={d.runId} onChange={(e) => setRun(Number(e.target.value) === d.currentRun ? null : Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs">
              {Array.from({ length: d.currentRun }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Test run {n}</option>)}
            </select>
          )}
        </div>
        {d?.enabled && <div className="mt-2 space-y-0.5 text-[11px] text-slate-400">{d.config.symbols.map((s) => <div key={s}><span className="font-mono text-slate-200">{s}</span>: {d.notes[s] ?? "checking…"}</div>)}</div>}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {d?.books.map((b) => (
          <Card key={b.book} title={NAMES[b.book]} right={<Badge tone={b.book === "strict" ? "green" : "amber"}>{b.book === "strict" ? "only proven edge after fees" : "trades more, edge NOT proven"}</Badge>}>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Balance" value={fmtUsd(b.equity)} />
              <Stat label="Today P&L" value={fmtUsd(b.today)} tone={tone(b.today)} />
              <Stat label="Total P&L" value={fmtUsd(b.net)} tone={tone(b.net)} />
              <Stat label="Closed trades" value={b.closed} />
              <Stat label="Win rate" value={b.winRate == null ? "—" : `${(b.winRate * 100).toFixed(0)}%`} />
              <Stat label="Max drawdown" value={`${b.maxDrawdownPct.toFixed(2)}%`} />
              <Stat label="Open P&L" value={fmtUsd(b.unrealized)} tone={tone(b.unrealized)} />
              <Stat label="Fees paid" value={fmtUsd(b.fees)} />
            </div>
          </Card>
        ))}
      </div>

      <Card title={`Open trades (${open.length})`}>
        {open.length === 0 ? <div className="text-xs text-slate-500">No open trade. The bot is waiting for a setup.</div> : (
          <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">{open.map((t) => <OpenTrade key={t.id} t={t} />)}</div>
        )}
      </Card>

      <div className="flex gap-1">
        {(["practice", "strict"] as const).map((b) => <button key={b} onClick={() => setBook(b)} className={`rounded px-3 py-1 text-xs ${book === b ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400"}`}>{NAMES[b]}</button>)}
      </div>

      <Card title={`Daily journal · ${NAMES[book]} · Indian time`}>
        <Table head={["Date", "Trades", "Win / Loss", "SL / Target", "Gross", "Fees", "Net P&L", "Return", "Balance", "Best / Worst", "Max DD", "Bot running"]}
          empty="The journal starts after you press Start."
          rows={[...(current?.journal ?? [])].reverse().map((r) => ({ key: r.day, cells: [r.day, r.trades, `${r.wins} / ${r.losses}`, `${r.stops} / ${r.targets}`, fmtUsd(r.gross), fmtUsd(r.fees), <b key="n" className={color(r.net)}>{fmtUsd(r.net)}</b>, <span key="r" className={color(r.net)}>{pct(r.returnPct)}</span>, fmtUsd(r.endEquity), `${fmtUsd(r.best)} / ${fmtUsd(r.worst)}`, fmtUsd(r.maxDrawdown), `${(d?.uptime[r.day] ?? 0).toFixed(0)}%`] }))} />
      </Card>

      <Card title={`Trade history · ${NAMES[book]}`}>
        <Table head={["#", "Coin", "Side", "Opened", "Closed", "Entry", "Stop-loss", "TP1", "TP2", "Exit", "Result", "Net P&L", "Why entered"]} empty="No closed trades yet."
          rows={closed.map((t) => ({ key: String(t.id), cells: [t.id, t.symbol, <b key="s" className={t.side === "long" ? "text-emerald-400" : "text-rose-400"}>{t.side === "long" ? "BUY" : "SELL"}</b>, time(t.openedAt), time(t.closedAt), fmtPrice(t.entry), fmtPrice(t.initialStop), fmtPrice(t.tp1), fmtPrice(t.tp2), fmtPrice(t.exitPrice), t.exitReason, <b key="p" className={color(t.netPnl ?? 0)}>{fmtUsd(t.netPnl)}</b>, t.entryReason] }))} />
      </Card>

      <Card title="Bot activity log">
        <div className="max-h-52 overflow-auto font-mono text-[11px] text-slate-400">
          {d?.events.length ? d.events.map((e) => <div key={e.id}><span className="text-slate-600">{time(e.at)}</span> {e.message}</div>) : "Nothing yet."}
        </div>
      </Card>

      <p className="text-[11px] text-slate-500">
        The browser can be closed, but the server must stay on. If it was off, open trades are checked against the missed candles when it returns; no new trades are invented for that time (see &quot;Bot running&quot;).
        Fills are simulated with spread, taker fees and stop slippage; funding and real queue position are not modelled, so real results can be worse.
      </p>
    </main>
  );
}

function OpenTrade({ t }: { t: Trade }) {
  const lo = Math.min(t.initialStop, t.tp2), hi = Math.max(t.initialStop, t.tp2);
  const pos = (v: number) => `${Math.max(0, Math.min(100, ((t.side === "long" ? v - lo : hi - v) / (hi - lo)) * 100))}%`;
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex items-center justify-between text-sm">
        <span><b className={t.side === "long" ? "text-emerald-400" : "text-rose-400"}>{t.side === "long" ? "BUY" : "SELL"}</b> <span className="font-mono">{t.symbol}</span> <span className="text-[10px] text-slate-500">{NAMES[t.book as "strict"]}</span></span>
        <b className={color(t.unrealized ?? 0)}>{fmtUsd(t.unrealized)}</b>
      </div>
      <div className="relative my-3 h-2 rounded bg-gradient-to-r from-rose-600/60 via-slate-700 to-emerald-600/60">
        {([["Entry", t.entry, "bg-slate-200"], ["TP1", t.tp1, "bg-emerald-300"]] as const).map(([n, v, c]) => <div key={n} title={n} className={`absolute -top-1 h-4 w-0.5 ${c}`} style={{ left: pos(v) }} />)}
        {t.mark != null && <div title="Price now" className="absolute -top-1 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-white bg-sky-500" style={{ left: pos(t.mark) }} />}
      </div>
      <div className="grid grid-cols-3 gap-1">
        <Stat label="Stop-loss" value={fmtPrice(t.stop)} tone="neg" sub={t.tp1Hit ? "moved to entry" : `risk ${fmtUsd(t.riskUsd)}`} />
        <Stat label="Entry" value={fmtPrice(t.entry)} sub={time(t.openedAt)} />
        <Stat label="Now" value={fmtPrice(t.mark)} />
        <Stat label="TP1 (half)" value={fmtPrice(t.tp1)} tone="pos" sub={t.tp1Hit ? "booked ✓" : undefined} />
        <Stat label="TP2" value={fmtPrice(t.tp2)} tone="pos" />
      </div>
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: { key: string; cells: React.ReactNode[] }[]; empty: string }) {
  if (!rows.length) return <div className="text-xs text-slate-500">{empty}</div>;
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full whitespace-nowrap text-[11px]">
        <thead className="text-slate-500"><tr>{head.map((h) => <th key={h} className="pr-3 text-left font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.key} className="border-t border-slate-800">{r.cells.map((c, i) => <td key={i} className="py-1 pr-3 font-mono">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
