import net from "node:net";

export function validatePublicOrigin(value) {
  if (!value) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("PAPERLIB_PUBLIC_ORIGIN must be an HTTPS origin without credentials, path, query, or fragment.");
  return url.origin;
}

export function httpsRequired(request, publicOrigin) {
  if (!publicOrigin || request.socket.encrypted) return false;
  const address = request.socket.remoteAddress;
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
  const host = String(request.headers.host ?? "");
  // Keep same-machine health checks available; forwarded metadata is trusted
  // only from the local Cloudflare tunnel, never an arbitrary remote client.
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
  const cloudflare = loopback && net.isIP(String(request.headers["cf-connecting-ip"] ?? ""));
  if (loopback && localHost && !cloudflare) return false;
  if (!cloudflare) return true;
  let scheme;
  try { scheme = JSON.parse(request.headers["cf-visitor"] ?? "{}").scheme; } catch {}
  scheme ??= request.headers["x-forwarded-proto"];
  return scheme !== "https";
}

export function secureLocation(publicOrigin, url) {
  const target = new URL(publicOrigin);
  target.pathname = url.pathname;
  for (const [key, value] of url.searchParams) if (!["password", "username"].includes(key.toLowerCase())) target.searchParams.append(key, value);
  return target.href;
}
