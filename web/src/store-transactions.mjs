import { AsyncLocalStorage } from "node:async_hooks";

// Serializes a store's mutations and rolls its in-memory `data` back when one throws.
// A change that fails validation or cannot be persisted is therefore never visible to
// other requests and is never written later by an unrelated successful save.
// Nested calls (a wrapped method calling another) run inside the outer transaction.
export function transactional(store, methods) {
  const active = new AsyncLocalStorage();
  let tail = Promise.resolve();
  store.transaction = (work) => {
    if (active.getStore()) return work();
    const task = tail.then(() => active.run(true, async () => {
      const snapshot = structuredClone(store.data);
      try { return await work(); }
      catch (error) { store.data = snapshot; throw error; }
    }));
    tail = task.catch(() => {});
    return task;
  };
  for (const name of methods) {
    const original = store[name];
    if (typeof original !== "function") throw new Error(`Cannot make ${name} transactional.`);
    store[name] = (...args) => store.transaction(() => original.apply(store, args));
  }
  return store;
}
