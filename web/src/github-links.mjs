const RESERVED_PATHS = new Set([
  "about", "apps", "collections", "contact", "customer-stories", "enterprise", "events", "explore",
  "features", "issues", "login", "marketplace", "new", "notifications", "orgs", "pricing", "pulls",
  "readme", "search", "security", "settings", "signup", "sponsors", "topics", "trending", "users",
]);

function valuesFrom(input, output = []) {
  if (typeof input === "string") output.push(input);
  else if (Array.isArray(input)) input.forEach((value) => valuesFrom(value, output));
  else if (input && typeof input === "object") Object.values(input).forEach((value) => valuesFrom(value, output));
  return output;
}

export function canonicalGithubUrl(value) {
  const raw = String(value ?? "").trim().replace(/^\/\//, "https://").replace(/^www\./i, "https://www.");
  const candidate = /^github\.com\//i.test(raw) ? `https://${raw}` : raw;
  try {
    const url = new URL(candidate);
    const hostname = url.hostname.toLocaleLowerCase().replace(/^www\./, "");
    if (hostname !== "github.com") return "";
    const [owner, rawRepository, extra] = url.pathname.split("/").filter(Boolean);
    const repository = rawRepository?.replace(/\.git$/i, "").replace(/\.+$/, "");
    if (!owner || !repository || extra || RESERVED_PATHS.has(owner.toLocaleLowerCase())) return "";
    if (!/^[a-z\d_.-]+$/i.test(owner) || !/^[a-z\d_.-]+$/i.test(repository)) return "";
    return `https://github.com/${owner}/${repository}`;
  } catch {
    return "";
  }
}

export function githubUrlsFrom(...inputs) {
  const urls = [];
  const seen = new Set();
  const pattern = /(?:https?:\/\/|\/\/|www\.)?github\.com\/[a-z\d_.-]+\/[a-z\d_.-]+(?:\.git)?(?:[?#][^\s<>"']*)?/gi;
  for (const value of valuesFrom(inputs)) {
    for (const match of value.matchAll(pattern)) {
      const url = canonicalGithubUrl(match[0]);
      const key = url.toLocaleLowerCase();
      if (url && !seen.has(key)) {
        seen.add(key);
        urls.push(url);
      }
      if (urls.length >= 10) return urls;
    }
  }
  return urls;
}
