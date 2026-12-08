// A fixed window of requests per account, in memory (as the annotation limit in server.mjs): at most `points` in each
// `ms`, counted from an account's first request in the window. A refused request spends nothing. Windows that are over
// are dropped as new requests come in.
export function createAccountWindow({ points, ms, now = Date.now }) {
  const windows = new Map();
  return {
    take(key) {
      const at = now();
      for (const [old, entry] of windows) if (at - entry.since >= ms) windows.delete(old);
      const entry = windows.get(key) ?? { since: at, count: 0 };
      if (entry.count >= points) return false;
      entry.count += 1;
      windows.set(key, entry);
      return true;
    },
    size: () => windows.size,
  };
}
