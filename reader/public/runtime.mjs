// Shared reader runs either standalone or inside the authenticated Web workspace.
export const integrated = location.pathname.startsWith('/reader/');
export let account = null;
let locked = false;
function lock() {
  if (locked) return;
  locked = true;
  document.body.hidden = true;
  location.replace('/');
}
if (integrated) {
  const response = await fetch('/api/session', { cache: 'no-store' });
  const result = response.ok ? await response.json() : null;
  account = result?.data?.identity;
  if (!account || account.role === 'visitor') { lock(); throw new Error('Sign in to use the reader.'); }
  const check = async () => {
    try {
      const response = await fetch('/api/session', { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) { lock(); return; }
      if (response.ok) {
        const identity = (await response.json()).data?.identity;
        if (identity?.accountId !== account.accountId || identity?.role === 'visitor') lock();
      }
    } catch { /* Offline reading remains available to this already-open account. */ }
  };
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  setInterval(() => { if (!document.hidden) void check(); }, 15_000);
  let lastActivity = 0;
  const touch = event => {
    if (!event.isTrusted || locked || Date.now() - lastActivity < 30_000) return;
    lastActivity = Date.now();
    void fetch('/api/reader/activity', { method: 'PUT', headers: { 'X-LitraLib-Reader-Account': account.accountId } }).then(response => {
      if ([401, 403].includes(response.status)) lock();
    }).catch(() => {});
  };
  for (const event of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(event, touch, { passive: true });
}
export const storageKey = name => integrated ? `${name}:${account.accountId}` : name;
export async function readerFetch(url, options = {}) {
  if (!integrated) return fetch(url, options);
  if (locked) throw new Error('Your session has ended.');
  const response = await fetch(url.replace(/^\/api\//, '/api/reader/'), {
    ...options, headers: { ...options.headers, 'X-LitraLib-Reader-Account': account.accountId },
  });
  if ([401, 403].includes(response.status)) { lock(); throw new Error('Your session changed. Sign in again.'); }
  return response;
}
