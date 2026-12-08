function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizedIdentifier(value) {
  return text(value)
    .toLocaleLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "")
    .replace(/^arxiv:\s*/, "")
    .replace(/v\d+$/, "")
    .trim();
}

function normalizedTitle(value) {
  return text(value)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function venueQuality(value) {
  const venue = text(value).replace(/[{}]/g, "");
  if (!venue) return 0;
  if (/\barxiv\b|\bcorr\b|\brepository\b/i.test(venue)) return 1;
  if (/\blecture notes in computer science\b/i.test(venue)) return 2;
  if (/^(?:CVPR|ICCV|ECCV|WACV|NeurIPS|ICML|ICLR|AAAI|ACL|EMNLP)(?:W)?$/i.test(venue)) return 6;
  if (/\bconference\b|\bproceedings\b|\bjournal\b|\btransactions\b|\bworkshop\b/i.test(venue)) return 5;
  return 4;
}

function bestVenue(candidate = {}) {
  return ["journal", "booktitle", "series", "organization"]
    .map((field) => ({ field, value: text(candidate[field]), quality: venueQuality(candidate[field]) }))
    .sort((left, right) => right.quality - left.quality || right.value.length - left.value.length)[0] ?? { field: "", value: "", quality: 0 };
}

function sourceNames(candidate = {}) {
  const names = Array.isArray(candidate._providerNames)
    ? candidate._providerNames
    : text(candidate._providerName).split("+");
  return names.map(text).filter(Boolean);
}

function normalizedCandidate(candidate = {}) {
  const normalized = { ...candidate };
  const venue = bestVenue(candidate);
  if (venue.value) normalized.journal = venue.value;
  normalized._providerNames = [...new Set(sourceNames(candidate))];
  normalized._providerName = normalized._providerNames.join(" + ");
  return normalized;
}

function sameWork(left, right) {
  const leftDoi = normalizedIdentifier(left.doi);
  const rightDoi = normalizedIdentifier(right.doi);
  if (leftDoi && rightDoi && leftDoi === rightDoi) return true;
  const leftArxiv = normalizedIdentifier(left.arxiv);
  const rightArxiv = normalizedIdentifier(right.arxiv);
  if (leftArxiv && rightArxiv && leftArxiv === rightArxiv) return true;
  const leftTitle = normalizedTitle(left.title);
  const rightTitle = normalizedTitle(right.title);
  if (!leftTitle || leftTitle !== rightTitle) return false;
  const leftYear = Number.parseInt(left.year, 10);
  const rightYear = Number.parseInt(right.year, 10);
  return !Number.isFinite(leftYear) || !Number.isFinite(rightYear) || Math.abs(leftYear - rightYear) <= 2;
}

function doiQuality(value) {
  const doi = normalizedIdentifier(value);
  if (!doi) return 0;
  return /^10\.48550\/arxiv\./i.test(doi) ? 1 : 2;
}

function mergePair(current, incoming) {
  const currentVenue = bestVenue(current);
  const incomingVenue = bestVenue(incoming);
  const merged = { ...current };
  const fillFields = [
    "title", "titleAbbr", "authors", "year", "type", "abstract", "doi", "arxiv", "journal", "booktitle",
    "series", "organization", "url", "volume", "number", "pages", "publisher", "issn", "isbn",
  ];
  for (const field of fillFields) {
    if (!text(merged[field]) && text(incoming[field])) merged[field] = incoming[field];
  }

  if (text(incoming.abstract).length > text(merged.abstract).length) merged.abstract = incoming.abstract;
  if (doiQuality(incoming.doi) > doiQuality(merged.doi)) merged.doi = incoming.doi;

  if (incomingVenue.quality > currentVenue.quality) {
    merged.journal = incomingVenue.value;
    for (const field of ["year", "type", "booktitle", "series", "organization"]) {
      if (text(incoming[field])) merged[field] = incoming[field];
    }
  }

  merged.githubUrls = [...new Set([...(Array.isArray(merged.githubUrls) ? merged.githubUrls : []), ...(Array.isArray(incoming.githubUrls) ? incoming.githubUrls : [])])];
  merged._providerNames = [...new Set([...sourceNames(merged), ...sourceNames(incoming)])];
  merged._providerName = merged._providerNames.join(" + ");
  return merged;
}

export function mergeMetadataCandidates(candidates = []) {
  const merged = [];
  for (const rawCandidate of Array.isArray(candidates) ? candidates : []) {
    if (!rawCandidate || typeof rawCandidate !== "object" || !text(rawCandidate.title)) continue;
    const candidate = normalizedCandidate(rawCandidate);
    const index = merged.findIndex((existing) => sameWork(existing, candidate));
    if (index === -1) merged.push(candidate);
    else merged[index] = mergePair(merged[index], candidate);
  }
  return merged;
}
