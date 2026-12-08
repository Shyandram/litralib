const TAG_FILTER_KINDS = new Set(["folder", "private-tag", "shared-tag", "tag"]);

function normalizedFilter(filter = {}) {
  return {
    kind: typeof filter.kind === "string" ? filter.kind : "",
    value: typeof filter.value === "string" ? filter.value : "",
  };
}

export function isTagFilterKind(kind) {
  return TAG_FILTER_KINDS.has(kind);
}

export function tagFilterKey(filter = {}) {
  const normalized = normalizedFilter(filter);
  return normalized.kind + ":" + normalized.value;
}

export function toggleTagFilter(filters = [], filter = {}) {
  const normalized = normalizedFilter(filter);
  if (!isTagFilterKind(normalized.kind) || !normalized.value) return [...filters];
  const key = tagFilterKey(normalized);
  const existing = filters.findIndex((item) => tagFilterKey(item) === key);
  if (existing !== -1) return filters.filter((_, index) => index !== existing);
  return [...filters, normalized];
}

export function paperMatchesTagFilters(paper = {}, filters = [], sharedTags = []) {
  return filters.every(({ kind, value }) => {
    if (kind === "folder") return (paper.folders ?? []).includes(value);
    if (kind === "private-tag") return (paper.privateTags ?? []).includes(value);
    if (kind === "shared-tag") return sharedTags.some((tag) => tag.id === value && (tag.paperIds ?? []).includes(paper.id));
    if (kind === "tag") return (paper.tags ?? []).includes(value);
    return true;
  });
}
