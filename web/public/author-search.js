function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function removeBibtexAccents(value) {
  return String(value ?? "")
    .replace(/\\["'\x60^~=.uvHckbdtr]\s*\{?([\p{L}])\}?/gu, "$1")
    .replace(/[{}\\]/g, "");
}

function cleanAuthorName(value) {
  let name = text(value)
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  name = name
    .replace(/^(?:(?:\(?\d{1,3}\)?[.)]?|\[\d{1,3}\])\s+)+/u, "")
    .replace(/\s*(?:\[[\d\s,;:.\-]+\]|\([\d\s,;:.\-]+\)|[\u00b9\u00b2\u00b3\u2070-\u2079*\u2020\u2021]+)$/u, "")
    .replace(/(\p{L}|\})\d+(?:\s*,\s*\d+)*$/u, "$1")
    .replace(/\s+\d+(?:\s*,\s*\d+)*$/u, "")
    .trim();
  return name && !/^[\d\s,;:.[\]()-]+$/.test(name) ? name : "";
}

function naturalRecord(value) {
  const name = cleanAuthorName(value);
  if (!name) return null;
  const parts = name.split(/\s+/).filter(Boolean);
  const family = parts.pop() ?? "";
  return { name, family, given: parts.join(" ") };
}

function invertedRecord(parts) {
  const values = parts.map(cleanAuthorName).filter(Boolean);
  if (!values.length) return null;
  const family = values.shift() ?? "";
  const suffix = /^(?:jr|sr|ii|iii|iv)\.?$/i.test(values.at(-1) ?? "") ? values.pop() : "";
  const given = values.join(" ");
  const name = [given, family, suffix].filter(Boolean).join(" ");
  return name ? { name, family, given } : null;
}

const FAMILY_PARTICLES = new Set(["al", "bin", "da", "de", "del", "della", "der", "di", "du", "la", "le", "van", "von"]);

function likelyFamilyChunk(value) {
  const parts = cleanAuthorName(value).split(/\s+/).filter(Boolean);
  if (parts.length === 1) return true;
  return parts.slice(0, -1).every((part) => FAMILY_PARTICLES.has(part.replace(/[^\p{L}]/gu, "").toLocaleLowerCase()));
}

function recordsFromCommaGroup(value, forceInverted = false) {
  const parts = String(value ?? "").split(/\s*,\s*/).map(cleanAuthorName).filter(Boolean);
  if (parts.length < 2) {
    const record = naturalRecord(parts[0] ?? value);
    return record ? [record] : [];
  }
  if (parts.length === 2) {
    if (forceInverted || likelyFamilyChunk(parts[0]) || parts[1].split(/\s+/).length === 1) {
      const record = invertedRecord(parts);
      return record ? [record] : [];
    }
    return parts.map(naturalRecord).filter(Boolean);
  }
  if (likelyFamilyChunk(parts[0]) && /^(?:jr|sr|ii|iii|iv)\.?$/i.test(parts.at(-1))) {
    const record = invertedRecord(parts);
    return record ? [record] : [];
  }
  if (parts.length % 2 === 0 && parts.filter((_, index) => index % 2 === 0).every(likelyFamilyChunk)) {
    const records = [];
    for (let index = 0; index < parts.length; index += 2) {
      const record = invertedRecord(parts.slice(index, index + 2));
      if (record) records.push(record);
    }
    return records;
  }
  return parts.map(naturalRecord).filter(Boolean);
}

function recordsFromString(value) {
  const numbered = text(value)
    .replace(/\r?\n+/g, "; ")
    .replace(/\s+\d{1,3}[.)]?\s+(?=\p{Lu})/gu, "; ");
  const groups = numbered.split(/\s+(?:and|&)\s+|[;|]+/iu);
  const repeatedInvertedFormat = groups.length > 1
    && /\s+(?:and|&)\s+/iu.test(numbered)
    && groups.every((group) => group.includes(","));
  return groups.flatMap((group) => recordsFromCommaGroup(group, repeatedInvertedFormat));
}

function recordsFromObject(value) {
  if (!value || typeof value !== "object") return [];
  const family = text(value.family ?? value.familyName ?? value.last ?? value.lastName);
  const given = text(value.given ?? value.givenName ?? value.first ?? value.firstName);
  if (family || given) {
    const name = cleanAuthorName([given, family].filter(Boolean).join(" "));
    return name ? [{ name, family: cleanAuthorName(family), given: cleanAuthorName(given) }] : [];
  }
  const candidate = [value.name, value.display_name, value.displayName, value.text, value.literal].find((item) => typeof item === "string");
  return recordsFromString(candidate ?? "");
}

export function parseAuthorNames(value, { deduplicate = true } = {}) {
  const inputs = Array.isArray(value) ? value : [value];
  const records = inputs.flatMap((item) => typeof item === "string" ? recordsFromString(item) : recordsFromObject(item));
  const seen = new Set();
  return records.filter((record) => {
    const key = removeBibtexAccents(record.name).normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
    if (!key || deduplicate && seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function normalizeAuthorNames(value) {
  return parseAuthorNames(value).map(({ name }) => name).join(" and ");
}

export function displayAuthorNames(value) {
  return parseAuthorNames(value).map(({ name }) => name).join("; ");
}

export function authorSearchAliases(value) {
  const aliases = new Set();
  for (const author of parseAuthorNames(value)) {
    const name = removeBibtexAccents(author.name);
    const family = removeBibtexAccents(author.family);
    const given = removeBibtexAccents(author.given);
    aliases.add(name);
    if (family && given) {
      aliases.add(family + " " + given);
      aliases.add(family + ", " + given);
      const initials = given.split(/[\s-]+/).filter(Boolean).map((part) => (part[0] ?? "").toUpperCase() + ".").join(" ");
      if (initials) {
        aliases.add(initials + " " + family);
        aliases.add(family + " " + initials);
      }
    }
  }
  return [...aliases];
}

export function authorSearchText(value) {
  return authorSearchAliases(value).join(" ");
}
