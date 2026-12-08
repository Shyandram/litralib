import { githubUrlsFrom } from "./github-links.mjs";

const FIELD_MAP = {
  author: "authors",
  title: "title",
  journal: "journal",
  booktitle: "booktitle",
  year: "year",
  month: "month",
  volume: "volume",
  number: "number",
  pages: "pages",
  publisher: "publisher",
  series: "series",
  edition: "edition",
  editor: "editor",
  howpublished: "howpublished",
  organization: "organization",
  school: "school",
  institution: "institution",
  address: "address",
  abstract: "abstract",
  doi: "doi",
  isbn: "isbn",
  issn: "issn",
  url: "url",
  note: "note",
};

function escapeBibtex(value) {
  return String(value ?? "").replaceAll("\\", "\\textbackslash{}").replaceAll("{", "\\{").replaceAll("}", "\\}");
}

function citationKey(paper, index) {
  const surname = (paper.authors || "paper").split(/[;,]| and /i)[0].trim().split(/\s+/).at(-1) || "paper";
  const word = (paper.title || "untitled").replace(/[^a-z0-9 ]/gi, "").trim().split(/\s+/)[0] || "untitled";
  return `${surname}${paper.year || "nd"}${word}${index ? index + 1 : ""}`.replace(/[^a-z0-9:_-]/gi, "");
}

export function papersToBibtex(papers, { keyFor = citationKey } = {}) {
  return papers
    .map((paper, index) => {
      const fields = [
        ["title", paper.title],
        ["author", paper.authors],
        ["journal", paper.journal],
        ["booktitle", paper.booktitle],
        ["year", paper.year],
        ["month", paper.month],
        ["volume", paper.volume],
        ["number", paper.number],
        ["pages", paper.pages],
        ["publisher", paper.publisher],
        ["doi", paper.doi],
        ["url", paper.url],
        ["github", paper.githubUrls?.join(", ")],
        ["abstract", paper.abstract],
        ["note", paper.note],
        ["keywords", paper.folders?.join(", ")],
      ].filter(([, value]) => value);
      return `@${paper.type || "article"}{${keyFor(paper, index)},\n${fields
        .map(([name, value]) => `  ${name} = {${escapeBibtex(value)}}`)
        .join(",\n")}\n}`;
    })
    .join("\n\n");
}

function extractEntries(source) {
  const entries = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf("@", cursor);
    if (start === -1) break;
    const brace = source.indexOf("{", start);
    if (brace === -1) break;
    let depth = 1;
    let quote = false;
    let end = brace + 1;
    for (; end < source.length && depth > 0; end += 1) {
      const char = source[end];
      if (char === '"' && source[end - 1] !== "\\") quote = !quote;
      if (!quote && char === "{") depth += 1;
      if (!quote && char === "}") depth -= 1;
    }
    if (depth === 0) entries.push(source.slice(start, end));
    cursor = end;
  }
  return entries;
}

function parseFields(body) {
  const fields = {};
  let cursor = body.indexOf(",") + 1;
  while (cursor > 0 && cursor < body.length) {
    while (/[\s,]/.test(body[cursor] ?? "")) cursor += 1;
    const nameMatch = body.slice(cursor).match(/^([a-z][a-z0-9_-]*)\s*=\s*/i);
    if (!nameMatch) break;
    const name = nameMatch[1].toLowerCase();
    cursor += nameMatch[0].length;
    const opener = body[cursor];
    let value = "";
    if (opener === "{" || opener === '"') {
      const closer = opener === "{" ? "}" : '"';
      let depth = opener === "{" ? 1 : 0;
      cursor += 1;
      while (cursor < body.length) {
        const char = body[cursor];
        if (opener === "{" && char === "{") depth += 1;
        if (char === closer && (opener === '"' || depth === 1)) {
          cursor += 1;
          break;
        }
        if (opener === "{" && char === "}") depth -= 1;
        value += char;
        cursor += 1;
      }
    } else {
      const end = body.indexOf(",", cursor);
      value = body.slice(cursor, end === -1 ? undefined : end).trim();
      cursor = end === -1 ? body.length : end;
    }
    fields[name] = value.replace(/\\([{}])/g, "$1").trim();
  }
  return fields;
}

export function bibtexToPapers(source) {
  return extractEntries(String(source ?? "")).map((entry) => {
    const type = entry.slice(1, entry.indexOf("{")).trim().toLowerCase();
    const fields = parseFields(entry.slice(entry.indexOf("{") + 1, -1));
    const paper = { type, folders: fields.keywords ? fields.keywords.split(",").map((tag) => tag.trim()).filter(Boolean) : [] };
    for (const [bibtexField, paperField] of Object.entries(FIELD_MAP)) {
      if (fields[bibtexField]) paper[paperField] = fields[bibtexField];
    }
    paper.githubUrls = githubUrlsFrom(fields.github, fields.code, fields.repository, fields.url);
    return paper;
  });
}
