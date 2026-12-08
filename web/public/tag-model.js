// Finder-style tags: public, shared and private tags in one list, each with the viewer's own colour.
// Pure functions; the sidebar, the tag menu and the dots all read from here.

// Finder's seven colours, in Finder's order (the server accepts exactly these).
export const TAG_COLOR_NAMES = { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple", gray: "Gray" };

const PUBLIC_ROLES = ["admin", "editor", "editor-pro"];
const KIND_RANK = { private: 0, shared: 1, public: 2 };
const fold = (value) => String(value ?? "").trim().toLocaleLowerCase();
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.key.localeCompare(b.key);

export function tagKey({ kind, name, id }) {
  return kind === "shared" ? `shared:${id}` : `${kind}:${name}`;
}

const ownsOrBelongs = (tag, identity) => tag.owner?.id === identity?.accountId || (tag.members ?? []).some((member) => member.id === identity?.accountId);

export function libraryTags({ folders = [], privateTags = [], sharedTags = [], papers = [], preferences = {}, identity }) {
  const colors = preferences?.colors ?? {};
  const tags = new Map();
  const add = (tag) => { if (!tags.has(tag.key)) tags.set(tag.key, { ...tag, color: colors[tag.key] ?? null, count: 0 }); };
  for (const name of folders) add({ key: tagKey({ kind: "public", name }), kind: "public", name, mine: true });
  for (const name of privateTags) add({ key: tagKey({ kind: "private", name }), kind: "private", name, mine: true });
  for (const paper of papers) {
    for (const name of paper.folders ?? []) add({ key: tagKey({ kind: "public", name }), kind: "public", name, mine: true });
    for (const name of paper.privateTags ?? []) add({ key: tagKey({ kind: "private", name }), kind: "private", name, mine: true });
  }
  for (const tag of sharedTags) add({ key: tagKey({ kind: "shared", id: tag.id }), kind: "shared", name: tag.name, id: tag.id, ownerName: tag.owner?.name ?? "", mine: ownsOrBelongs(tag, identity) });
  for (const paper of papers) for (const key of paperTagKeys(paper, sharedTags)) if (tags.has(key)) tags.get(key).count += 1;
  return [...tags.values()];
}

export function paperTagKeys(paper, sharedTags = []) {
  return [
    ...(paper.folders ?? []).map((name) => tagKey({ kind: "public", name })),
    ...(paper.privateTags ?? []).map((name) => tagKey({ kind: "private", name })),
    ...sharedTags.filter((tag) => (tag.paperIds ?? []).includes(paper.id)).map((tag) => tagKey({ kind: "shared", id: tag.id })),
  ];
}

const orderedPinned = (tags, preferences) => {
  const order = preferences?.order ?? [];
  const place = (tag) => { const at = order.indexOf(tag.key); return at < 0 ? Infinity : at; };
  return tags.filter((tag) => tag.mine && tag.color).sort((a, b) => place(a) - place(b) || byName(a, b));
};

export function sidebarTags(tags, preferences) {
  const pinned = orderedPinned(tags, preferences);
  const pinnedKeys = new Set(pinned.map((tag) => tag.key));
  return { pinned, rest: tags.filter((tag) => !pinnedKeys.has(tag.key)).sort(byName) };
}

export function canApply(tag, paper, identity) {
  const role = identity?.role;
  if (!role || role === "visitor") return false;
  if (tag.kind === "public") return PUBLIC_ROLES.includes(role) && Boolean(paper?.permissions?.canEdit);
  if (tag.kind === "shared") return role === "admin" || Boolean(tag.mine);
  return true;
}

export function matchTags(query, tags) {
  const needle = fold(query);
  const rank = (tag) => [fold(tag.name) === needle ? 0 : 1, tag.color ? 0 : 1, KIND_RANK[tag.kind] ?? 3];
  return tags
    .filter((tag) => !needle || fold(tag.name).includes(needle))
    .sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      for (let index = 0; index < x.length; index += 1) if (x[index] !== y[index]) return x[index] - y[index];
      return byName(a, b);
    });
}

export function resolveTyped(name, tags, papers, identity) {
  const clean = String(name ?? "").trim();
  const same = tags.filter((tag) => fold(tag.name) === fold(clean));
  const usable = (tag) => (papers.length ? papers.some((paper) => canApply(tag, paper, identity)) : tag.kind !== "public" || PUBLIC_ROLES.includes(identity?.role));
  const ordered = matchTags(clean, same);
  const use = ordered.find(usable);
  if (use) return { action: "use", tag: use };
  const publicTag = same.find((tag) => tag.kind === "public");
  if (publicTag && papers.length) return { action: "choices", choices: [
    { label: `Suggest "${publicTag.name}" as a public tag for these papers`, action: "suggest", name: publicTag.name },
    { label: `Create private tag "${clean}"`, action: "create-private", name: clean },
  ] };
  return { action: "create-private", name: clean };
}

// New tag dialog: a tag of the chosen kind with the same name (any case) is used instead of making a duplicate; someone
// else's shared tag does not count. When the person cannot add public tags, "public" means suggesting it for review.
export function newTagOutcome({ kind, name, color = null }, tags, { suggestPublic = false } = {}) {
  const clean = String(name ?? "").trim();
  const same = tags.find((tag) => tag.kind === kind && fold(tag.name) === fold(clean) && (kind !== "shared" || tag.mine));
  if (kind === "public" && suggestPublic) return { action: "suggest", name: same?.name ?? clean };
  if (same) return { action: "use", tag: same };
  return { action: "create", kind, name: clean, color };
}

const hasTag = (tag, paper, sharedTags) => {
  if (tag.kind === "public") return (paper.folders ?? []).includes(tag.name);
  if (tag.kind === "private") return (paper.privateTags ?? []).includes(tag.name);
  return (sharedTags.find((item) => item.id === tag.id)?.paperIds ?? []).includes(paper.id);
};

export function menuState(tag, papers, sharedTags = []) {
  const count = papers.filter((paper) => hasTag(tag, paper, sharedTags)).length;
  return count === 0 ? "none" : count === papers.length ? "all" : "some";
}

export function colorTargets(tags, preferences) {
  const targets = {};
  for (const tag of orderedPinned(tags, preferences)) if (!targets[tag.color]) targets[tag.color] = tag;
  return targets;
}
