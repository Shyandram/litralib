import crypto from "node:crypto";
import { IDLE_MINUTES, DEFAULT_IDLE_MINUTES } from "../public/session-policy.js";
export { IDLE_MINUTES, DEFAULT_IDLE_MINUTES } from "../public/session-policy.js";

// Per-browser sessions, never persisted/exported. Restart requires fresh login.
// Ordinary API reads/polling do not extend the idle deadline.
export class SessionActivity {
  constructor(now = Date.now) { this.now = now; this.records = new Map(); }
  key(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
  register(token, expiresAt, minutes = DEFAULT_IDLE_MINUTES) {
    const now = this.now();
    for (const [key, value] of this.records) if (now >= value.expiresAt || now - value.lastActivity >= value.minutes * 60_000) this.records.delete(key);
    if (this.records.size >= 10_000) throw Object.assign(new Error("Too many active sessions. Try again later."), { status: 503 });
    this.records.set(this.key(token), { expiresAt, lastActivity: now, minutes: IDLE_MINUTES.has(minutes) ? minutes : DEFAULT_IDLE_MINUTES });
  }
  get(token) {
    if (!token) return null;
    const key = this.key(token), record = this.records.get(key);
    if (!record) return null;
    if (this.now() >= record.expiresAt || this.now() - record.lastActivity >= record.minutes * 60_000) {
      this.records.delete(key); return null;
    }
    return record;
  }
  touch(token, minutes) {
    if (!IDLE_MINUTES.has(minutes)) throw Object.assign(new Error("Choose an allowed automatic-lock duration."), { status: 400, code: "INVALID_IDLE_TIMEOUT" });
    const record = this.get(token);
    if (!record) return null;
    record.minutes = minutes; record.lastActivity = this.now();
    return { idleMinutes: minutes };
  }
  remove(token) { if (token) this.records.delete(this.key(token)); }
}
