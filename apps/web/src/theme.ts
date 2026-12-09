// Light or dark: the device setting decides until the visitor picks one with the toggle.
// public/theme.js applies a saved pick before first paint; this keeps the toggle and browser chrome in step.

type Theme = 'light' | 'dark';

const KEY = 'watchsesh:theme';
const root = document.documentElement;
const deviceDark = matchMedia('(prefers-color-scheme: dark)');
const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

const deviceTheme = (): Theme => (deviceDark.matches ? 'dark' : 'light');
const currentTheme = (): Theme => (root.dataset.theme as Theme | undefined) ?? deviceTheme();

function sync(toggle: HTMLButtonElement): void {
  const dark = currentTheme() === 'dark';
  toggle.setAttribute('aria-pressed', String(dark));
  toggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  themeColor?.setAttribute('content', getComputedStyle(document.body).backgroundColor);
}

function apply(theme: Theme): void {
  // Picking what the device already uses goes back to following the device.
  try {
    if (theme === deviceTheme()) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {}
  if (theme === deviceTheme()) delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function initThemeToggle(toggle: HTMLButtonElement): void {
  sync(toggle);
  deviceDark.addEventListener('change', () => sync(toggle));
  toggle.addEventListener('click', () => {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    // A root snapshot cross-fade duplicates Safari's sticky/backdrop layers.
    // Change the palette in one paint; the toggle icon keeps its own motion.
    apply(next);
    sync(toggle);
  });
}
