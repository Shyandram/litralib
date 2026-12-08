import { installNavigation } from './navigation.mjs';
import { app, BrowserWindow, dialog, Menu, utilityProcess, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

app.setName('LitraLib Reader');
let window, worker, origin, stopping = false, importing = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.whenReady().then(start).catch(async error => {
    await dialog.showMessageBox({ type: 'error', title: 'LitraLib could not start', message: error.message });
    app.quit();
  });
}

async function start() {
  const dataDir = path.join(app.getPath('userData'), 'library');
  worker = utilityProcess.fork(fileURLToPath(new URL('./worker.mjs', import.meta.url)), [dataDir], { serviceName: 'LitraLib local library' });
  const ready = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('The local library did not start in time.')), 30_000);
    const onExit = () => { clearTimeout(timeout); reject(new Error('The local library exited during startup.')); };
    worker.once('exit', onExit);
    worker.once('message', message => {
      clearTimeout(timeout); worker.removeListener('exit', onExit);
      if (message.type === 'ready') resolve(message);
      else reject(new Error(message.message || 'The local library did not start.'));
    });
  });
  origin = ready.origin;
  worker.on('exit', () => { if (!stopping) { dialog.showErrorBox('Local library stopped', 'Restart LitraLib to continue reading. Your library remains on disk.'); app.quit(); } });
  window = new BrowserWindow({
    title: 'LitraLib Reader', width: 1440, height: 960, minWidth: 900, minHeight: 640,
    show: false, backgroundColor: '#f5f5f4',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: 'persist:litralib-reader' },
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  installNavigation(window.webContents, { origin, openExternal: url => shell.openExternal(url) });
  if (ready.cookie) {
    const equals = ready.cookie.indexOf('=');
    await window.webContents.session.cookies.set({ url: origin, name: ready.cookie.slice(0, equals), value: ready.cookie.slice(equals + 1), httpOnly: true, sameSite: 'lax' });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Open PDF…', accelerator: 'CmdOrCtrl+O', click: openPdfs },
      { label: 'Library location…', click: () => dialog.showMessageBox(window, { message: 'Your local library', detail: dataDir }) },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  window.once('ready-to-show', () => window.show());
  await window.loadURL(origin);
}

async function openPdfs() {
  if (!window || importing) return;
  importing = true;
  try {
    const selection = await dialog.showOpenDialog(window, { title: 'Open papers', filters: [{ name: 'PDF papers', extensions: ['pdf'] }], properties: ['openFile', 'multiSelections'] });
    if (selection.canceled) return;
    let lastId;
    for (const filename of selection.filePaths) {
      const stat = await fs.stat(filename);
      if (!stat.isFile() || stat.size >= 10 * 1024 * 1024) throw new Error(`${path.basename(filename)} must be smaller than 10 MB.`);
      const response = await window.webContents.session.fetch(`${origin}/api/papers/upload`, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(path.basename(filename)) },
        body: await fs.readFile(filename),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `Import failed (${response.status}).`);
      lastId = result.data.id;
    }
    if (lastId) await window.loadURL(`${origin}/#paper=${encodeURIComponent(lastId)}`);
  } catch (error) {
    await dialog.showMessageBox(window, { type: 'error', title: 'Could not open PDF', message: error.message });
  } finally { importing = false; }
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (stopping || !worker) return;
  event.preventDefault(); stopping = true;
  const finish = () => { clearTimeout(timer); app.quit(); };
  const timer = setTimeout(() => { worker?.kill(); app.quit(); }, 12_000);
  worker.once('exit', finish);
  worker.postMessage('stop');
});
