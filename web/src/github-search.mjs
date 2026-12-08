import { canonicalGithubUrl } from "./github-links.mjs";

const CACHE_MS = 30 * 60 * 1000;
const cache = new Map();
let requestQueue = Promise.resolve();

function clean(value, maximum = 1_000) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export function buildGithubRepositoryQuery(value) {
  const title = clean(value)
    .normalize("NFKC")
    .replace(/["\\]/g, " ")
    .replace(/[^\p{L}\p{N}._:+-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (title.length < 3) throw new Error("Enter a paper title before searching GitHub.");
  return `"${title}" in:name,description,readme is:public fork:false archived:false`;
}

export function mapGithubRepository(item = {}) {
  const url = canonicalGithubUrl(item.html_url);
  if (!url || item.private === true) return null;
  return {
    url,
    fullName: clean(item.full_name, 200),
    description: clean(item.description, 500),
    language: clean(item.language, 80),
    stars: Math.max(0, Number.parseInt(item.stargazers_count, 10) || 0),
    forks: Math.max(0, Number.parseInt(item.forks_count, 10) || 0),
    updatedAt: clean(item.updated_at, 50),
    topics: Array.isArray(item.topics) ? item.topics.map((topic) => clean(topic, 80)).filter(Boolean).slice(0, 12) : [],
  };
}

function queued(operation) {
  const task = requestQueue.catch(() => undefined).then(operation);
  requestQueue = task.catch(() => undefined);
  return task;
}

function rateLimitMessage(response) {
  const retryAfter = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
  const reset = Number.parseInt(response.headers.get("x-ratelimit-reset") ?? "", 10);
  if (Number.isFinite(retryAfter)) return `GitHub search rate limit reached. Try again in ${retryAfter} seconds.`;
  if (Number.isFinite(reset)) return `GitHub search rate limit reached. Try again after ${new Date(reset * 1000).toLocaleTimeString()}.`;
  return "GitHub search rate limit reached. Try again shortly.";
}

export async function searchGithubRepositories(settings = {}, input = {}, { fetchImpl = fetch } = {}) {
  if (settings.enabled === false) throw new Error("GitHub repository search is disabled.");
  const query = buildGithubRepositoryQuery(input.title);
  const cached = cache.get(query);
  if (cached && Date.now() - cached.time < CACHE_MS) return structuredClone(cached.result);
  return queued(async () => {
    const repeated = cache.get(query);
    if (repeated && Date.now() - repeated.time < CACHE_MS) return structuredClone(repeated.result);
    const params = new URLSearchParams({ q: query, per_page: "10", page: "1" });
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "PaperlibPrivateWeb/0.17 (personal research library)",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    };
    let response;
    try {
      response = await fetchImpl(`https://api.github.com/search/repositories?${params}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new Error(error.name === "TimeoutError" ? "GitHub repository search timed out." : "Cannot reach GitHub repository search.");
    }
    if ([403, 429].includes(response.status)) throw new Error(rateLimitMessage(response));
    if (response.status === 422) throw new Error("GitHub rejected this repository search. Shorten the paper title and try again.");
    if (!response.ok) throw new Error(`GitHub repository search returned HTTP ${response.status}.`);
    const payload = await response.json();
    const repositories = (Array.isArray(payload.items) ? payload.items : []).map(mapGithubRepository).filter(Boolean);
    const reset = Number.parseInt(response.headers.get("x-ratelimit-reset") ?? "", 10);
    const result = {
      repositories,
      incomplete: payload.incomplete_results === true,
      rateLimit: {
        remaining: Math.max(0, Number.parseInt(response.headers.get("x-ratelimit-remaining") ?? "", 10) || 0),
        resetAt: Number.isFinite(reset) ? new Date(reset * 1000).toISOString() : "",
      },
    };
    cache.set(query, { time: Date.now(), result });
    return structuredClone(result);
  });
}
