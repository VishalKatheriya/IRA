const $ = (id) => document.getElementById(id);
let backend = "", current = "", pinned = false;

function norm(u) { return (u || "").trim().replace(/\/+$/, ""); }

async function init() {
  const s = await chrome.storage.sync.get(["backendUrl", "pinned"]);
  backend = norm(s.backendUrl) || (self.IRA_DEFAULT_BACKEND && self.IRA_DEFAULT_BACKEND.startsWith("http") ? norm(self.IRA_DEFAULT_BACKEND) : "");
  pinned = !!s.pinned; $("pin").checked = pinned;
  if (!backend) { $("setup").hidden = false; $("frame").hidden = true; return; }
  const l = await chrome.storage.local.get(["currentSymbol"]);
  update(l.currentSymbol || "");
}

function update(sym) {
  if (pinned && current) return;
  if (!sym) { if (!current) { $("hint").hidden = false; $("frame").hidden = true; } return; }
  if (sym === current) return;
  current = sym;
  $("sym").textContent = sym;
  $("hint").hidden = true; $("frame").hidden = false;
  $("frame").src = backend + "/terminal?embed=1&symbol=" + encodeURIComponent(sym);
}

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && ch.currentSymbol) update(ch.currentSymbol.newValue);
  if (area === "sync" && ch.backendUrl) { backend = norm(ch.backendUrl.newValue); current = ""; init(); }
});
$("pin").addEventListener("change", (e) => { pinned = e.target.checked; chrome.storage.sync.set({ pinned }); if (!pinned) chrome.storage.local.get(["currentSymbol"]).then((l) => update(l.currentSymbol || "")); });
$("opts").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("save").addEventListener("click", async () => {
  const u = norm($("url").value);
  if (!/^https?:\/\//.test(u)) return alert("Enter a full http(s) URL");
  await chrome.storage.sync.set({ backendUrl: u });
  $("setup").hidden = true; init();
});
init();
