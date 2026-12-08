import assert from 'node:assert/strict';
import test from 'node:test';

// Fake browser globals: theme.js reads them when called, never at import.
function browser({ stored, dark = false } = {}) {
  const listeners = { media: [], storage: [] };
  const root = { dataset: {}, style: {} };
  const store = new Map(stored === undefined ? [] : [['paperlib-theme', stored]]);
  const media = { matches: dark, addEventListener: (_, run) => listeners.media.push(run) };
  Object.assign(globalThis, {
    document: { documentElement: root },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    matchMedia: () => media,
    addEventListener: (type, run) => listeners[type]?.push(run)
  });
  return { root, store, media, listeners };
}
const { THEMES, storedTheme, applyTheme, watchTheme } = await import('../public/theme.js');

test('THEMES lists the six choices with their labels', () => {
  assert.deepEqual(THEMES, [
    { value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' },
    { value: 'sepia', label: 'Sepia' }, { value: 'dim', label: 'Dim' }, { value: 'contrast', label: 'High contrast' }
  ]);
});

test('storedTheme falls back to system for unknown value', () => {
  browser({ stored: 'neon' });
  assert.equal(storedTheme(), 'system');
  browser();
  assert.equal(storedTheme(), 'system');
  browser({ stored: 'sepia' });
  assert.equal(storedTheme(), 'sepia');
  browser();
  globalThis.localStorage.getItem = () => { throw new Error('blocked'); };
  assert.equal(storedTheme(), 'system', 'blocked storage is not an error');
});

test('applyTheme dim sets color-scheme dark', () => {
  const { root } = browser();
  assert.equal(applyTheme('dim'), 'dim');
  assert.deepEqual([root.dataset.theme, root.dataset.themePreference, root.style.colorScheme], ['dim', 'dim', 'dark']);
});

test('sepia and contrast are light themes; dark is dark', () => {
  const { root } = browser({ dark: true });
  for (const [value, scheme] of [['sepia', 'light'], ['contrast', 'light'], ['light', 'light'], ['dark', 'dark']]) {
    applyTheme(value);
    assert.equal(root.dataset.theme, value);
    assert.equal(root.style.colorScheme, scheme, value);
  }
});

test('system resolves through prefers-color-scheme and an unknown value becomes system', () => {
  const dark = browser({ dark: true });
  assert.equal(applyTheme('system'), 'system');
  assert.deepEqual([dark.root.dataset.theme, dark.root.style.colorScheme], ['dark', 'dark']);
  const light = browser({ dark: false });
  assert.equal(applyTheme('vaporwave'), 'system');
  assert.deepEqual([light.root.dataset.theme, light.root.dataset.themePreference, light.root.style.colorScheme], ['light', 'system', 'light']);
});

test('applyTheme with no argument reads the stored preference', () => {
  const { root } = browser({ stored: 'dim' });
  assert.equal(applyTheme(), 'dim');
  assert.equal(root.dataset.theme, 'dim');
});

test('watchTheme follows the system only while the preference is system, and syncs other tabs by storage event', () => {
  const env = browser({ stored: 'system' });
  const seen = [];
  watchTheme((preference) => seen.push(preference));
  applyTheme();
  env.media.matches = true;
  env.listeners.media.forEach((run) => run());
  assert.equal(env.root.dataset.theme, 'dark');
  applyTheme('sepia');
  env.media.matches = false;
  env.listeners.media.forEach((run) => run());
  assert.equal(env.root.dataset.theme, 'sepia', 'a chosen theme ignores the system change');
  env.store.set('paperlib-theme', 'dim');
  env.listeners.storage.forEach((run) => run({ key: 'other' }));
  assert.equal(env.root.dataset.theme, 'sepia', 'other keys are ignored');
  env.listeners.storage.forEach((run) => run({ key: 'paperlib-theme' }));
  assert.equal(env.root.dataset.theme, 'dim');
  assert.equal(seen.at(-1), 'dim');
});

test('every page script takes its theme from theme.js and none keeps its own copy', async () => {
  const { readFile } = await import('node:fs/promises');
  const versions = new Set();
  for (const file of ['app.js', 'paper-page.js', 'weekly.js', 'research-page.js', 'writing.js']) {
    const code = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const imported = /from ['"]\.?\/theme\.js\?v=([\w.-]+)['"]/.exec(code);
    assert.ok(imported, `${file} imports theme.js`);
    versions.add(imported[1]);
    assert.doesNotMatch(code, /matchMedia\(['"]\(prefers-color-scheme/, `${file} has no theme media query of its own`);
    assert.doesNotMatch(code, /dataset\.theme\s*=/, `${file} does not set the theme itself`);
  }
  assert.equal(versions.size, 1, 'every page imports the same theme.js version');
});
