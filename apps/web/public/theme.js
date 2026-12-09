// Applies a saved light or dark choice before first paint. Without one, the device setting decides.
try {
  const theme = localStorage.getItem('watchsesh:theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  const dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#10121c' : '#faf3e6');
} catch {}
