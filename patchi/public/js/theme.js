// Light / dark look. Loaded in <head> before the page is drawn, so a dark page never flashes white. The choice stays on the device.
(() => {
  const KEY = 'theme', system = matchMedia('(prefers-color-scheme: dark)');
  const get = () => { try { const v = localStorage.getItem(KEY); return ['light', 'dark', 'auto'].includes(v) ? v : 'light'; } catch { return 'light'; } };
  let choice = get();
  const isDark = () => choice === 'dark' || (choice === 'auto' && system.matches);
  const apply = () => { document.documentElement.dataset.theme = isDark() ? 'dark' : 'light'; dispatchEvent(new Event('themechange')); };
  const set = (v) => { choice = v; try { localStorage.setItem(KEY, v); } catch { /* private window: lasts until closed */ } apply(); };
  system.addEventListener('change', apply);
  addEventListener('storage', (e) => { if (e.key === KEY) { choice = get(); apply(); } });
  window.appTheme = { get choice() { return choice; }, isDark, set };
  apply();
})();
