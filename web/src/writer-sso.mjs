// LitraLib sign-in for Writer (contract v1, CLAUDE-CODEX-DECISION.md). Writer has no passwords of its own: a signed-in
// library member opens /api/writing/signin, gets a one-time code (60 s, single use, memory only) and is sent to
// Writer's /litralib/sso, whose server redeems the code here over the private loopback connection with a shared secret.
// Writer also asks /api/writing/sso/status to end sessions of accounts that were disabled or lost their role.
// Each code is bound to the browser that asked for it: the 303 also sets a 60-second HttpOnly cookie, scoped to Writer's
// litralib/sso path, and Writer must send its value with the code. A sign-in link sent to someone else fails, so no one
// can be signed in to Writer as another account (login CSRF).
import crypto from 'node:crypto';

export const WRITER_ROLES = ['admin', 'editor-pro', 'editor'];
const CODE_TTL_MS = 60_000;
const MAX_CODES = 1000;

export function writerSsoSecret(value) {
  const secret = String(value ?? '').trim();
  if (!secret) return '';
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('PAPERLIB_WRITER_SSO_SECRET must be 64 hexadecimal characters.');
  return secret.toLowerCase();
}

// `next` must stay inside Writer's mount: a plain path, no scheme/host, no `//`, backslashes, dot segments or controls.
export function writerNext(value, mountPath) {
  const fallback = mountPath + 'project';
  const next = String(value ?? '');
  if (!next) return fallback;
  if (next.length > 600 || !next.startsWith(mountPath) || /[\\\u0000-\u001f\u007f]/.test(next) || next.includes('//')) return null;
  const pathPart = next.split(/[?#]/)[0];
  let decoded;
  try { decoded = decodeURIComponent(pathPart); } catch { return null; }
  if (/(^|\/)\.\.?(\/|$)/.test(decoded) || decoded.includes('\\') || decoded.includes('//')) return null;
  return next;
}

export function createWriterSso({ secret = '', writingBase = '', now = () => Date.now() } = {}) {
  const enabled = Boolean(secret && writingBase);
  const mountPath = writingBase ? new URL(writingBase).pathname : '/';
  const codes = new Map(); // sha256(code) -> { accountId, binding: sha256(nonce), expiresAt }
  const digest = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');
  const sweep = () => { const t = now(); for (const [key, entry] of codes) if (entry.expiresAt <= t) codes.delete(key); };
  return {
    enabled,
    mountPath,
    allowedRole: (role) => WRITER_ROLES.includes(role),
    next: (value) => writerNext(value, mountPath),
    cookieName: 'litralib_writer_sso',
    cookiePath: mountPath + 'litralib/sso',
    mint(accountId) {
      sweep();
      if (codes.size >= MAX_CODES) codes.delete(codes.keys().next().value);
      const code = crypto.randomBytes(32).toString('base64url'), binding = crypto.randomBytes(32).toString('base64url');
      codes.set(digest(code), { accountId, binding: digest(binding), expiresAt: now() + CODE_TTL_MS });
      return { code, binding };
    },
    // Consumed on any well-formed attempt; null when unknown, used, expired or sent without its browser binding.
    redeem(code, binding) {
      const wellFormed = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
      if (!wellFormed(code) || !wellFormed(binding)) return undefined;
      const key = digest(code), entry = codes.get(key);
      codes.delete(key);
      if (!entry || entry.expiresAt <= now()) return null;
      const given = Buffer.from(digest(binding)), expected = Buffer.from(entry.binding);
      return crypto.timingSafeEqual(given, expected) ? entry.accountId : null;
    },
    authorized(header) {
      if (!enabled) return false;
      const match = String(header ?? '').match(/^Bearer\s+([a-f0-9]{64})$/i);
      if (!match) return false;
      const given = Buffer.from(match[1].toLowerCase()), expected = Buffer.from(secret);
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    },
    signinRedirect(code, next) {
      const target = new URL('litralib/sso', writingBase);
      target.searchParams.set('code', code);
      target.searchParams.set('next', next);
      return target.href;
    },
  };
}
