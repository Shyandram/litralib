import crypto from "node:crypto";

import { ADMIN_PASSWORD_MIN_LENGTH } from "../public/password-policy.js";

const COOKIE_NAME = "paperlib_session";

function encode(value) {
  return Buffer.from(value).toString("base64url");
}

function sign(value, secret) {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex"), minimumLength = ADMIN_PASSWORD_MIN_LENGTH) {
  if (password.length < minimumLength) throw new Error(`Password must contain at least ${minimumLength} characters.`);
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, plainPassword, storedHash) {
  if (storedHash) {
    const [scheme, salt, expected] = storedHash.split("$");
    if (scheme !== "scrypt" || !salt || !expected) return false;
    const actual = crypto.scryptSync(password, salt, 64).toString("hex");
    return safeEqual(actual, expected);
  }
  return Boolean(plainPassword) && safeEqual(password, plainPassword);
}

export function createSession(secret, hours, version = 1, identity = {}) {
  const role = ["admin", "editor", "editor-pro", "user", "user-pro", "visitor"].includes(identity.role) ? identity.role : "admin";
  const accountId = typeof identity.accountId === "string" && identity.accountId ? identity.accountId : "admin";
  const payload = encode(JSON.stringify({ exp: Date.now() + hours * 60 * 60 * 1000, nonce: crypto.randomUUID(), version, role, accountId }));
  return `${payload}.${sign(payload, secret)}`;
}

export function sessionPayload(token, secret) {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(sign(payload, secret), signature)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!Number.isFinite(value.exp) || value.exp <= Date.now() || !Number.isSafeInteger(value.version)) return null;
    return {
      exp: value.exp,
      version: value.version,
      role: ["admin", "editor", "editor-pro", "user", "user-pro", "visitor"].includes(value.role) ? value.role : "admin",
      accountId: typeof value.accountId === "string" && value.accountId ? value.accountId : "admin",
    };
  } catch {
    return null;
  }
}

export function verifySession(token, secret, expectedVersion = 1) {
  const value = sessionPayload(token, secret);
  return Boolean(value && value.version === expectedVersion);
}

export function readSessionCookie(request) {
  const cookies = Object.fromEntries(
    (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key, value]) => key && value)
      .map(([key, ...value]) => [key, value.join("=")]),
  );
  return cookies[COOKIE_NAME] ?? "";
}

export function sessionCookie(token, hours, secure = false) {
  return [
    `${COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${hours * 60 * 60}`,
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearSessionCookie(secure = false) {
  return [
    `${COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0",
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}
