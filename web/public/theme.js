// The colour themes every page shares. The choice is per browser (localStorage `paperlib-theme`), set in Settings → Appearance.
// applyTheme puts the resolved theme on <html data-theme> (system becomes light or dark); the CSS token blocks key off it.
// Dark themes ('dark', 'dim') are listed in DARK_THEMES; the stylesheets that special-case dark list `dim` beside `dark`.
export const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'dim', label: 'Dim' },
  { value: 'contrast', label: 'High contrast' }
];
export const THEME_KEY = 'paperlib-theme';
const DARK_THEMES = new Set(['dark', 'dim']);
const known = (value) => THEMES.some((theme) => theme.value === value);
const systemIsDark = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches === true;

export function storedTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return known(value) ? value : 'system';
  } catch { return 'system'; }
}

export function applyTheme(preference = storedTheme()) {
  const normalized = known(preference) ? preference : 'system';
  const resolved = normalized === 'system' ? (systemIsDark() ? 'dark' : 'light') : normalized;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = normalized;
  root.style.colorScheme = DARK_THEMES.has(resolved) ? 'dark' : 'light';
  return normalized;
}

// Follow the system while the preference is "system", and follow a change made in another tab.
export function watchTheme(onChange) {
  const sync = (preference) => { applyTheme(preference); onChange?.(document.documentElement.dataset.themePreference); };
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (document.documentElement.dataset.themePreference === 'system') sync('system');
  });
  globalThis.addEventListener?.('storage', (event) => { if (event.key === THEME_KEY) sync(storedTheme()); });
}
