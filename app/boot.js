// Apply saved appearance before first paint to avoid a flash (loaded synchronously in <head>).
(function () {
try {
  var s = JSON.parse(localStorage.getItem('folio.settings') || '{}');
  var d = document.documentElement;
  if (window.__TAURI__) { d.classList.add('app'); if (/Mac/.test(navigator.platform)) d.classList.add('app-mac'); }
  var dark = s.mode === 'dark' || ((!s.mode || s.mode === 'system') && matchMedia('(prefers-color-scheme: dark)').matches);
  d.dataset.mode = dark ? 'dark' : 'light';
  if (["standard","paper","sepia","forest"].indexOf(s.theme) >= 0) d.dataset.theme = s.theme;
  if (s.font) d.dataset.font = s.font;
  if (s.width) d.dataset.width = s.width;
  if (s.size) d.style.setProperty('--font-size', s.size + 'px');
} catch (e) {}
})();
