// The app's theme on this device: Auto (the device's), Light or Dark (Settings, Preferences).
// Loaded before the page draws, so it never flashes the other theme.
(() => {
  const root = document.documentElement;
  const apply = (t) => {
    root.classList.remove("light", "dark");
    if (t) root.classList.add(t);
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.media = t ? (m.content === "#131b17") === (t === "dark") ? "all" : "not all" : m.dataset.media || m.media;
  };
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.dataset.media = m.media;
  let t = "";
  try { t = localStorage.getItem("ws-theme") || ""; } catch {}
  apply(t);
  window.wsTheme = { get: () => t, set: (v) => { t = v; try { v ? localStorage.setItem("ws-theme", v) : localStorage.removeItem("ws-theme"); } catch {} apply(v); } };
})();
