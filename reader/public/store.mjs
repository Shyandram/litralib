import { account, integrated } from './runtime.mjs';
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(integrated ? 'litralib-reader-' + account.accountId : 'paper-reader', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('papers', { keyPath: 'id' });
    request.result.createObjectStore('files');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function transaction(storeName, mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = operation(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error('Storage was interrupted.'));
  });
}
export const savePaper = (paper) =>
  transaction('papers', 'readwrite', (store) => store.put(paper));
export const getPaper = (id) =>
  transaction('papers', 'readonly', (store) => store.get(id));
export const getFile = (id) =>
  transaction('files', 'readonly', (store) => store.get(id));
export const saveFile = (id, bytes) =>
  transaction('files', 'readwrite', (store) => store.put(bytes, id));
export async function removePaper(id) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['papers', 'files'], 'readwrite');
    tx.objectStore('papers').delete(id);
    tx.objectStore('files').delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
export async function listPapers() {
  return (
    await transaction('papers', 'readonly', (store) => store.getAll())
  ).sort((a, b) => b.updatedAt - a.updatedAt);
}
