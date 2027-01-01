// IRA background service worker.
// SAFETY: makes no network requests to TradingView, reads no cookies, never automates the page.
importScripts("config.js");

chrome.runtime.onInstalled.addListener(async () => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  const { backendUrl } = await chrome.storage.sync.get("backendUrl");
  const def = self.IRA_DEFAULT_BACKEND;
  if (!backendUrl && def && def.startsWith("http")) await chrome.storage.sync.set({ backendUrl: def });
});
chrome.runtime.onStartup.addListener(() => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {}));

// Symbol updates from the read-only content script.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === "IRA_SYMBOL" && typeof msg.symbol === "string" && msg.symbol.length < 64) {
    chrome.storage.local.set({ currentSymbol: msg.symbol, symbolTabId: sender.tab ? sender.tab.id : null, symbolAt: Date.now() });
  }
});

// When the user switches tabs, ask that tab's content script (if any) to re-announce its symbol.
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.sendMessage(tabId, { type: "IRA_PING" }).catch(() => {});
});
