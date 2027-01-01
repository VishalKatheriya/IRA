import Link from "next/link";

const SAFE = [
  ["No TradingView API calls", "The extension never sends a single request to TradingView servers. All market data comes from Delta Exchange's official public API via this backend."],
  ["No cookies, no session access", "It has no 'cookies' permission and never reads your TradingView login, session tokens, or account data."],
  ["No DOM injection or automation", "Nothing is injected into TradingView's chart. It does not click, type, draw, or place alerts/orders for you. Analysis lives in Chrome's separate side panel."],
  ["Read-only symbol detection", "A tiny content script only reads the page URL and tab title (e.g. ?symbol=BINANCE:BTCUSDT) — the same information visible in your address bar."],
  ["No scraping", "Prices, candles, the order book and trades are never scraped from the TradingView page."],
  ["No order execution", "No order endpoints exist anywhere in the code. Trades can only be recorded as paper trades."],
];

const MODULES = [
  ["Simple mode (beginners)", "One clear BUY / SELL / WAIT signal with entry, stop-loss and targets drawn on the chart, explained in plain words."],
  ["30-day System Loading", "43,200 × 1m candles, funding & OI history, timestamp/duplicate/gap validation, instrument profile."],
  ["AutoML framework", "OLS, Ridge, Lasso, Elastic Net, Huber, Bayesian Ridge, Polynomial, Spline-GAM, Gradient Boosting, Online SGD + baselines."],
  ["Optimisation", "Gaussian-process Bayesian optimisation (EI), grid search, random search + successive halving, RFE, NNLS ensemble weights, adaptive cost thresholds."],
  ["Validation", "Purged walk-forward CV, dev/calibration/test split, overfit rejection, significance tests, cost-aware OOS backtest."],
  ["Probabilistic forecasts", "1/3/5/15m isotonic-calibrated P(up), split-conformal Q10–Q90 intervals, scenarios, Brier/ECE/pinball."],
  ["Regime engine", "GARCH(1,1), 3-state HMM, Kalman trend, Hawkes trade intensity, multi-factor direction score."],
  ["Liquidity intelligence", "Live L2: depth bands, imbalance, walls, HHI concentration, gaps, walk-the-book impact, cancellations & spoof-like pulls."],
  ["Participant flow", "Probabilistic size buckets, aggressor CVD, absorption / accumulation / distribution inferences."],
  ["Risk engine", "Fee/slippage/funding-aware sizing, isolated liquidation, R:R, and a strict NO TRADE gate."],
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#0c2340_0%,_#070d19_60%)]">
      <div className="mx-auto max-w-6xl px-5 py-10">
        <div className="text-[11px] uppercase tracking-[0.35em] text-sky-400">IRA · Institutional-grade research engine</div>
        <h1 className="mt-2 text-4xl font-bold text-white md:text-5xl">Adaptive Quant Intelligence <span className="text-sky-400">for TradingView</span></h1>
        <p className="mt-4 max-w-3xl text-slate-400">A model-agnostic quantitative research engine that follows the symbol you open on TradingView, runs a validated 30-day initialisation, and shows calibrated short-horizon forecasts, liquidity, participant flow, regimes and risk — in Chrome&apos;s side panel. Its goal is finding opportunities that survive fees and slippage, not just guessing direction.</p>
        <p className="mt-3 max-w-3xl text-slate-300"><b className="text-sky-300">New traders:</b> use <b>Simple mode</b> — one clear BUY / SELL / WAIT signal with entry, stop-loss and targets drawn on the chart, explained in plain words.</p>

        <Link href="/bot" className="mt-5 inline-block rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">▶ Auto Paper Trading Bot + daily journal</Link>

        <form action="/terminal" className="mt-6 flex max-w-xl gap-2">
          <input name="symbol" defaultValue="BINANCE:BTCUSDT.P" className="flex-1 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 outline-none focus:border-sky-500" />
          <button className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500">Open terminal</button>
        </form>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {["BTCUSD", "ETHUSD", "SOLUSD", "BINANCE:XRPUSDT.P", "BYBIT:DOGEUSDT"].map((s) => <Link key={s} href={`/terminal?symbol=${encodeURIComponent(s)}`} className="rounded border border-slate-700 px-2 py-0.5 text-slate-400 hover:border-sky-500 hover:text-sky-300">{s}</Link>)}
        </div>

        <section className="mt-12 rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-6">
          <h2 className="text-xl font-semibold text-emerald-300">Built to keep your TradingView account safe</h2>
          <p className="mt-1 text-sm text-slate-400">Account restrictions usually come from scraping, using private APIs, sharing/abusing sessions, or automating the site. IRA does none of these:</p>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {SAFE.map(([t, d]) => <div key={t} className="rounded-lg border border-slate-800 bg-slate-900/60 p-3"><div className="text-sm font-medium text-slate-100">✓ {t}</div><div className="mt-1 text-xs text-slate-400">{d}</div></div>)}
          </div>
          <p className="mt-3 text-[11px] text-slate-500">No third-party tool can give an absolute guarantee about another company&apos;s enforcement decisions, but this design stays within normal browsing behaviour: it only reads what&apos;s already in your address bar.</p>
        </section>

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
            <h2 className="text-xl font-semibold text-white">Install the Chrome extension</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-300">
              <li><a className="text-sky-400 underline" href="/ira-extension.zip">Download ira-extension.zip</a> and unzip it.</li>
              <li>Open <code className="rounded bg-black/50 px-1">chrome://extensions</code> and turn on <b>Developer mode</b>.</li>
              <li>Click <b>Load unpacked</b> and select the unzipped <code className="rounded bg-black/50 px-1">ira-extension</code> folder.</li>
              <li>Open the extension&apos;s <b>Options</b> and set the backend URL to this site&apos;s address (pre-filled with the current origin when opened from here).</li>
              <li>Open any chart on <code className="rounded bg-black/50 px-1">tradingview.com/chart</code> and click the IRA icon → the side panel follows your symbol automatically.</li>
            </ol>
            <p className="mt-3 text-xs text-slate-500">Manifest V3 · permissions: <code>sidePanel</code>, <code>storage</code>, and read-only access on tradingview.com to read the URL/title.</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
            <h2 className="text-xl font-semibold text-white">Architecture</h2>
            <pre className="mt-3 overflow-x-auto text-[11px] leading-relaxed text-slate-400">{`TradingView tab ──(URL/title only)──► content.js
        │                                    │ symbol
        ▼                                    ▼
  (untouched)                     background service worker
                                             │
                               Chrome Side Panel (iframe)
                                             │ HTTPS
                                             ▼
             IRA backend (Next.js API · TypeScript quant engine)
             ├─ Delta Exchange public REST (candles, L2, trades,
             │   funding, OI) — read-only, no keys
             ├─ AutoML · Bayesian opt · walk-forward · calibration
             ├─ Regime · liquidity · flow · risk engines
             └─ PostgreSQL: profiles, model registry, forecast log,
                paper trades, L2 snapshots, TV webhooks`}</pre>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold text-white">Engine modules</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {MODULES.map(([t, d]) => <div key={t} className="rounded-lg border border-slate-800 bg-slate-900/50 p-4"><div className="text-sm font-medium text-sky-300">{t}</div><div className="mt-1 text-xs text-slate-400">{d}</div></div>)}
          </div>
        </section>

        <p className="mt-10 text-[11px] text-slate-500">Research tool, not financial advice. Forecasts are probabilistic and frequently show &quot;no validated edge&quot; — that is the system working honestly. Historical order-book depth and individual trades are not available from public APIs and are never fabricated.</p>
      </div>
    </main>
  );
}
