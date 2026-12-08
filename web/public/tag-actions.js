// Finder-style tags: apply, remove, create and colour tags through the existing routes.
// `ctx` = { api, identity, sharedTags, preferences }; `api(path, { method, body })` resolves to the response data.
import { canApply, tagKey } from "./tag-model.js?v=3";

const has = (tag, paper, sharedTags) => {
  if (tag.kind === "public") return (paper.folders ?? []).includes(tag.name);
  if (tag.kind === "private") return (paper.privateTags ?? []).includes(tag.name);
  return (sharedTags.find((item) => item.id === tag.id)?.paperIds ?? []).includes(paper.id);
};

async function change(tag, papers, { api, identity, sharedTags = [] }, adding) {
  const targets = papers.filter((paper) => has(tag, paper, sharedTags) !== adding);
  const allowed = targets.filter((paper) => canApply(tag, paper, identity));
  const skipped = targets.length - allowed.length;
  if (!allowed.length) return { changed: 0, skipped };
  if (tag.kind === "shared") {
    const current = sharedTags.find((item) => item.id === tag.id)?.paperIds ?? [];
    const ids = new Set(allowed.map((paper) => paper.id));
    const paperIds = adding ? [...current, ...allowed.map((paper) => paper.id).filter((id) => !current.includes(id))] : current.filter((id) => !ids.has(id));
    await api(`/api/shared-tags/${tag.id}`, { method: "PATCH", body: { paperIds } });
    return { changed: allowed.length, skipped };
  }
  for (const paper of allowed) {
    if (tag.kind === "public") {
      const folders = adding ? [...(paper.folders ?? []), tag.name] : (paper.folders ?? []).filter((name) => name !== tag.name);
      await api(`/api/papers/${paper.id}`, { method: "PATCH", body: { folders } });
    } else {
      const tags = adding ? [...(paper.privateTags ?? []), tag.name] : (paper.privateTags ?? []).filter((name) => name !== tag.name);
      await api(`/api/papers/${paper.id}/private-tags`, { method: "PATCH", body: { tags } });
    }
  }
  return { changed: allowed.length, skipped };
}

export const applyTag = (tag, papers, ctx) => change(tag, papers, ctx, true);
export const removeTag = (tag, papers, ctx) => change(tag, papers, ctx, false);

export async function createTag({ kind, name, color = null, papers = [], members = [] }, ctx) {
  const clean = String(name ?? "").trim();
  let tag;
  if (kind === "public") {
    if (!papers.length) throw Object.assign(new Error("Choose papers for a public tag."), { code: "PUBLIC_TAG_PAPER_REQUIRED" });
    tag = { key: tagKey({ kind, name: clean }), kind, name: clean, mine: true };
    await applyTag(tag, papers, ctx);
  } else if (kind === "shared") {
    const created = await ctx.api("/api/shared-tags", { method: "POST", body: { name: clean, memberIds: members, paperIds: papers.map((paper) => paper.id) } });
    tag = { key: tagKey({ kind, id: created.id }), kind, name: created.name ?? clean, id: created.id, ownerName: created.owner?.name ?? "", mine: true };
  } else {
    tag = { key: tagKey({ kind: "private", name: clean }), kind: "private", name: clean, mine: true };
    if (papers.length) await applyTag(tag, papers, ctx);
    else await ctx.api("/api/private-tags", { method: "POST", body: { name: clean } });
  }
  if (color) await setTagColor(tag.key, color, ctx);
  return { ...tag, color, count: papers.length };
}

// Suggest a public tag for each paper; papers that already have it, or already have that suggestion waiting, are skipped.
export async function suggestTag(name, papers, { api }) {
  const folded = String(name ?? "").trim().toLocaleLowerCase();
  let changed = 0, skipped = 0;
  for (const paper of papers) {
    if ((paper.folders ?? []).some((folder) => folder.toLocaleLowerCase() === folded)) { skipped += 1; continue; }
    try { await api("/api/tag-suggestions", { method: "POST", body: { name, paperId: paper.id } }); changed += 1; }
    catch (error) { if (error.status === 409) skipped += 1; else throw error; }
  }
  return { changed, skipped };
}

const save = (api, colors, order) => api("/api/tag-preferences", { method: "PUT", body: { colors, order } });

export function setTagColor(key, color, { api, preferences = {} }) {
  const colors = { ...(preferences.colors ?? {}) };
  let order = [...(preferences.order ?? [])];
  if (color) colors[key] = color;
  else { delete colors[key]; order = order.filter((item) => item !== key); }
  return save(api, colors, order);
}

export function setTagOrder(keys, { api, preferences = {} }) {
  return save(api, { ...(preferences.colors ?? {}) }, [...new Set(keys)]);
}
