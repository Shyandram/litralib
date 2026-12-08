export const DEFAULT_SERVER = "https://paperlib.acmlab.cc";

export function normalizedServerUrl(value) {
  let url;
  try { url = new URL(String(value).trim()); }
  catch { throw new Error("Enter a valid LitraLib website URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("Use HTTPS, or HTTP on localhost for development.");
  }
  if (url.username || url.password) throw new Error("Use a website URL without a username or password.");
  return url.origin;
}
