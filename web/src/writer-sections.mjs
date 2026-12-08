// "Used in Writer" for a research map: the map owner's own section links, read from Writer's private loopback
// endpoint (POST /internal/litralib/map-sections, shared sign-in secret). Writer checks that the account's Writer user
// can still read each project; the library only forwards its own account ID for a map it already showed the owner.
const PROJECT = /^[a-f0-9]{24}$/;
const TARGET = /^(?:question|answer|next|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;

// '' (off) or a loopback HTTP origin such as http://127.0.0.1:18401 (Writer's web port, not its public gateway).
export function writerPrivateUrl(value) {
  if (!value) return "";
  let url;
  try { url = new URL(value); } catch { throw new Error("PAPERLIB_WRITER_PRIVATE_URL must be a loopback HTTP origin."); }
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PAPERLIB_WRITER_PRIVATE_URL must be a loopback HTTP origin.");
  }
  return url.origin;
}

export function createWriterSections({ origin = "", secret = "", writingBase = "", fetcher = fetch, timeoutMs = 5000 } = {}) {
  const enabled = Boolean(origin && secret && writingBase);
  return {
    enabled,
    async forMap(accountId, mapId) {
      if (!enabled) return { available: false, sections: [] };
      try {
        const response = await fetcher(origin + "/internal/litralib/map-sections", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
          headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ accountId, mapId }),
        });
        if (!response.ok) return { available: false, sections: [] };
        const data = await response.json();
        const sections = (Array.isArray(data?.sections) ? data.sections : []).filter((item) => item && PROJECT.test(item.projectId) && typeof item.targetId === "string" && TARGET.test(item.targetId))
          .slice(0, 200).map((item) => ({
            projectId: item.projectId, projectName: String(item.projectName || "Untitled project").slice(0, 200),
            heading: String(item.heading || "").slice(0, 200), targetId: item.targetId,
            // Built here from Writer's configured base, never taken from the response.
            url: new URL("project/" + item.projectId, writingBase).href,
          }));
        return { available: true, sections };
      } catch { return { available: false, sections: [] }; }
    },
    // LitraLib sign-out ends the account's Writer sessions at once (POST /internal/litralib/signout). Best effort:
    // if Writer is unreachable, its next session check (a few minutes) still signs the account out.
    async signOut(accountId) {
      if (!enabled || typeof accountId !== "string") return false;
      try {
        const response = await fetcher(origin + "/internal/litralib/signout", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(Math.min(timeoutMs, 2000)),
          headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ accountId }),
        });
        await response.body?.cancel().catch(() => {});
        return response.ok;
      } catch { return false; }
    },
  };
}
