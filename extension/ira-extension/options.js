(async () => {
  const s = await chrome.storage.sync.get("backendUrl");
  const def = self.IRA_DEFAULT_BACKEND && self.IRA_DEFAULT_BACKEND.startsWith("http") ? self.IRA_DEFAULT_BACKEND : "";
  document.getElementById("url").value = s.backendUrl || def;
  document.getElementById("save").onclick = async () => {
    const u = document.getElementById("url").value.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(u)) { document.getElementById("ok").textContent = "Enter a full http(s) URL"; return; }
    await chrome.storage.sync.set({ backendUrl: u });
    document.getElementById("ok").textContent = "Saved ✓";
  };
})();
