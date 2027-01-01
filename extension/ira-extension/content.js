// IRA content script — READ-ONLY.
// It only reads location.href and document.title (information already visible in the address bar / tab).
// It does NOT: modify the DOM, inject UI, read cookies/localStorage, call TradingView APIs,
// scrape prices, click, type, or automate anything. This keeps behaviour identical to normal browsing.
(function () {
  let last = "";
  function detect() {
    try {
      const u = new URL(location.href);
      const q = u.searchParams.get("symbol");
      if (q) return decodeURIComponent(q).toUpperCase();
      const m = location.pathname.match(/\/symbols\/([A-Z0-9_.:-]+)/i);
      if (m) return m[1].replace("-", ":").toUpperCase();
      const t = (document.title || "").trim().split(/\s+/)[0] || "";
      if (/^[A-Z0-9:._!-]{2,40}$/i.test(t)) return t.toUpperCase();
    } catch (e) { /* ignore */ }
    return "";
  }
  function announce(force) {
    const s = detect();
    if (s && (force || s !== last)) {
      last = s;
      try { chrome.runtime.sendMessage({ type: "IRA_SYMBOL", symbol: s }); } catch (e) { /* extension reloaded */ }
    }
  }
  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === "IRA_PING") announce(true); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) announce(true); });
  announce(true);
  setInterval(() => announce(false), 1500); // cheap local read; no network
})();
