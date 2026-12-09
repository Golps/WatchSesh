import { storage } from 'wxt/utils/storage';

type Theme = 'light' | 'dark';
const preference = storage.defineItem<Theme | null>('local:theme', { fallback: null });
export const theme = $state({ dark: false });
let initialized = false;
let selected: Theme | null = null;
let revision = 0;

export function initTheme(): void {
  if (initialized) return;
  initialized = true;
  const device = matchMedia('(prefers-color-scheme: dark)');
  const apply = (): void => {
    theme.dark = (selected ?? (device.matches ? 'dark' : 'light')) === 'dark';
    document.documentElement.dataset['theme'] = theme.dark ? 'dark' : 'light';
  };
  apply();
  device.addEventListener('change', apply);
  preference.watch((value) => {
    revision++;
    selected = value;
    apply();
  });
  void preference.getValue().then((value) => {
    if (revision === 0) {
      selected = value;
      apply();
    }
  });
}

export function toggleTheme(): void {
  revision++;
  selected = theme.dark ? 'light' : 'dark';
  theme.dark = selected === 'dark';
  document.documentElement.dataset['theme'] = selected;
  void preference.setValue(selected);
}
