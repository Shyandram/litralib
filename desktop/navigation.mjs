// Keep new reader/research windows in the same isolated session. Only ordinary
// external Web links may leave Electron; file and custom-protocol links are denied.
export function installNavigation(contents, { origin, openExternal }) {
  const destination = value => {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return 'deny';
      return url.origin === origin ? 'internal' : 'external';
    } catch { return 'deny'; }
  };
  const external = url => { void Promise.resolve(openExternal(url)).catch(error => console.error('Could not open external link:', error.message)); };
  contents.setWindowOpenHandler(({ url }) => {
    const target = destination(url);
    if (target === 'external') external(url);
    if (target !== 'internal') return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: {
      width: 1280, height: 900, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: 'persist:litralib-reader' },
    } };
  });
  contents.on('will-navigate', (event, url) => {
    const target = destination(url);
    if (target !== 'internal') { event.preventDefault(); if (target === 'external') external(url); }
  });
  contents.on('will-redirect', (event, url) => { if (destination(url) !== 'internal') event.preventDefault(); });
  contents.on('did-create-window', child => installNavigation(child.webContents, { origin, openExternal }));
}
