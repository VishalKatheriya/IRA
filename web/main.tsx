import React from "react";
import { createRoot } from "react-dom/client";
import { client } from "./db";
import schema from "./schema.sql";
import Home from "@/app/page";
import Bot from "@/app/bot/page";
import Terminal from "@/components/Terminal";
import { useRoute, route } from "./next";
import * as analysis from "@/app/api/analysis/route";
import * as bot from "@/app/api/bot/route";
import * as load from "@/app/api/load/route";
import * as paper from "@/app/api/paper/route";
import * as profile from "@/app/api/profile/route";
import * as risk from "@/app/api/risk/route";
import * as selftest from "@/app/api/selftest/route";
import * as symbols from "@/app/api/symbols/route";
import { startBotLoop } from "@/lib/bot/runner";

const api: Record<string, any> = { analysis, bot, load, paper, profile, risk, selftest, symbols };
const realFetch = window.fetch.bind(window);
async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const u = new URL(url, "http://local");
  const name = u.pathname.split("/")[2];
  if (name === "webhook") return Response.json({ signals: [] }); // needs a server
  const fn = api[name]?.[init.method ?? "GET"];
  if (!fn) return Response.json({ error: "Not available in the browser version" }, { status: 404 });
  return fn({ nextUrl: u, json: async () => JSON.parse(String(init.body)) });
}
window.fetch = (i: any, init?: RequestInit) => typeof i === "string" && i.startsWith("/api/") ? call(i, init) : realFetch(i, init);

// plain links and forms written for a server
addEventListener("click", async (e) => {
  const href = (e.target as Element).closest("a")?.getAttribute("href");
  if (!href?.startsWith("/")) return;
  e.preventDefault();
  if (href.endsWith(".zip")) return alert("The Chrome extension is not part of the web version.");
  if (!href.startsWith("/api/")) { location.hash = href; return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await (await call(href)).blob());
  a.download = "ira-trades.csv"; a.click();
});
addEventListener("submit", (e) => {
  const f = e.target as HTMLFormElement, to = f.getAttribute("action");
  if (!to) return;
  e.preventDefault();
  location.hash = to + "?" + new URLSearchParams(new FormData(f) as any);
});

function Chart({ q }: { q: string }) {
  const s = (new URLSearchParams(q).get("symbol") || "BTCUSD").toUpperCase();
  const tv = s.includes(":") ? s : "BINANCE:" + s.replace(/USDT?$/, "") + "USDT.P";
  const path = route().split("?")[0];
  return <>
    <div style={{ display: "flex", gap: 8, padding: 8 }}>
      {["BTC", "ETH", "SOL", "EDEN"].map((c) => <a key={c} href={`#${path}?symbol=${c}USD`} className={"rounded px-3 py-1 text-sm " + (tv.includes(":" + c + "USD") ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300")}>{c}</a>)}
    </div>
    <iframe key={tv} title="TradingView chart" style={{ width: "100%", height: 480, border: 0 }} src={"https://s.tradingview.com/widgetembed/?interval=1&theme=dark&symbol=" + encodeURIComponent(tv)} />
  </>;
}
function App() {
  const [path, q = ""] = useRoute().split("?");
  if (path === "/bot") return <><Bot /><Chart q={q} /></>;
  if (path === "/terminal") return <><Terminal /><Chart q={q} /></>;
  return <Home />;
}

const root = createRoot(document.getElementById("root")!);
root.render(<p style={{ padding: 24 }}>Starting the local database…</p>);
client.exec(schema).then(() => { startBotLoop(); root.render(<App />); })
  .catch((e) => root.render(<p style={{ padding: 24 }}>Could not start the database: {String(e)}. Reload, or try another browser.</p>));
