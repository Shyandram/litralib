// Builds the articles of one issue as elements. An issue is data: everything here is written as text, never as markup.
import { plainMath } from "./math-policy.js?v=0.31.0-math-3";

export const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
export const link = (href, text, cls = "") => { const node = el("a", cls, text); node.href = href; return node; };
export const external = (href, text, cls = "") => { const node = link(href, text, cls); node.target = "_blank"; node.rel = "noopener noreferrer"; return node; };
export const button = (text, cls, run) => { const node = el("button", cls, text); node.type = "button"; node.addEventListener("click", run); return node; };
export const topicName = (id) => (id ? id.replaceAll("-", " ").replace(/^./, (first) => first.toUpperCase()) : "");
export const monthName = (id) => new Date(`${id}-01T00:00:00Z`).toLocaleDateString("en", { timeZone: "UTC", month: "long", year: "numeric" });
export const dayName = (iso) => new Date(iso).toLocaleDateString("en", { timeZone: iso.length > 10 ? "Asia/Taipei" : "UTC", day: "numeric", month: "long", year: "numeric" });
export const SOURCE_NAMES = { conference: "Conference", journal: "Journal", preprint: "Preprint", repository: "Repository" };
const KINDS = { editorial: "Editorial", overview: "Month in review", feature: "Feature review", highlights: "Highlights", "in-depth": "In depth", proceedings: "Proceedings and journals", updates: "Research updates", references: "References" };
export const COVER = "cover";

const evidenceQuotes = (list) => list.flatMap((item) => (item.kind === "quote" ? [item] : item.kind === "derived" ? item.inputs.map((input) => input.evidence) : []));
export const blockEvidence = (block) => [...block.evidence, ...(block.rows ?? []).flat().flatMap((cell) => cell.evidence), ...(block.bars ?? []).flatMap((bar) => bar.evidence)];
const richOf = (block) => [...(block.content ? [block.content] : []), ...(block.items ?? []), ...(block.rows ?? []).flat().map((cell) => cell.content)];
const citedIn = (block) => richOf(block).flat().flatMap((part) => (part.ref ? [part.ref] : []));
const numbering = new WeakMap();
// References are numbered in the order an issue first uses them.
export function refNumbers(issue) {
  if (!numbering.has(issue)) {
    const order = new Set(issue.sections.flatMap((section) => section.blocks.flatMap((block) => [...citedIn(block), ...evidenceQuotes(blockEvidence(block)).map((item) => item.ref), ...(block.figure ? [issue.figures[block.figure].ref] : [])])));
    for (const id of Object.keys(issue.refs)) order.add(id);
    numbering.set(issue, new Map([...order].map((id, index) => [id, index + 1])));
  }
  return numbering.get(issue);
}

const words = (value) => value.split(/\s+/).filter(Boolean).length;
const blockWords = (block) => words([block.caption ?? "", ...(block.columns ?? []), ...richOf(block).flat().map((part) => part.text ?? ""), ...(block.bars ?? []).map((bar) => bar.label)].join(" "));
export const sectionWords = (issue, section) => words(`${section.title} ${section.standfirst}`) + section.blocks.reduce((total, block) => total + blockWords(block), 0) + (section.kind === "references" ? Object.keys(issue.refs).length * 20 : 0);

// "AI-drafted" and "editor-revised" come from how each block was made, not from a general statement.
function origin(issue, section) {
  const made = new Set(section.blocks.map((block) => block.origin));
  const approved = issue.approvedBy ? ` · Approved by ${issue.approvedBy}` : "";
  if (made.size === 1 && made.has("human")) return `Written by an editor${approved}`;
  return `${made.has("edited") || made.has("human") ? "AI-drafted, editor-revised" : "AI-drafted"}${approved}`;
}

export function renderSection(issue, sectionId, { onCite = () => {}, figureUrl = (sha256) => `/api/magazine/${issue.id}/figures/${sha256}.jpg` } = {}) {
  if (sectionId === COVER) return renderCover(issue);
  const section = issue.sections.find((item) => item.id === sectionId), numbers = refNumbers(issue);
  const article = el("article", `mag-article mag-${section.kind}`);
  const cite = (ref, block) => {
    const node = button(`[${numbers.get(ref)}]`, "mag-cite", () => onCite(ref, { section, block, control: node }));
    node.setAttribute("aria-label", `Reference ${numbers.get(ref)}: ${plainMath(issue.refs[ref].title)}`);
    return node;
  };
  // A citation stays on the line of the word before it.
  const rich = (target, content, block) => {
    for (const [index, part] of content.entries()) {
      if (part.ref) target.append(cite(part.ref, block));
      else target.append(content[index + 1]?.ref ? `${part.text.trimEnd()}\u2060` : part.text);
    }
    return target;
  };
  // Papers that support a block without being cited in its text.
  const uncited = (block) => { const cited = new Set(citedIn(block)); return [...new Set(evidenceQuotes(blockEvidence(block)).map((item) => item.ref))].filter((ref) => !cited.has(ref)); };
  const sources = (block) => { const refs = uncited(block); if (!refs.length) return []; const line = el("p", "mag-sources", "Sources: "); line.append(...refs.map((ref) => cite(ref, block))); return [line]; };

  const head = el("header", "mag-head"), title = el("h1", "", section.title);
  head.append(el("p", "mag-kicker", [topicName(section.topicId), KINDS[section.kind]].filter(Boolean).join(" · ")), title);
  if (section.standfirst) head.append(el("p", "mag-standfirst", section.standfirst));
  if (section.kind !== "references") head.append(el("p", "mag-origin", origin(issue, section)));
  article.append(head);

  const draw = {
    text: (block) => { const node = rich(el("p"), block.content, block); node.append(...uncited(block).map((ref) => cite(ref, block))); return node; },
    heading: (block) => rich(el("h2"), block.content, block),
    list: (block) => { const node = el("ul"); node.append(...block.items.map((item) => rich(el("li"), item, block))); return node; },
    table: (block) => {
      const node = el("figure", "mag-table"), box = el("div", "mag-table-box"), table = el("table"), row = el("tr"), body = el("tbody"), headRow = el("thead");
      box.tabIndex = 0; box.setAttribute("role", "region"); box.setAttribute("aria-label", block.caption);
      // Narrow screens stack the cells of a row (magazine.css); the roles keep it a table for screen readers there.
      const as = (part, role) => { part.setAttribute("role", role); return part; };
      as(table, "table"); as(headRow, "rowgroup"); as(body, "rowgroup"); as(row, "row");
      row.append(...block.columns.map((name) => { const cell = as(el("th", "", name), "columnheader"); cell.scope = "col"; return cell; }));
      body.append(...block.rows.map((cells) => { const line = as(el("tr"), "row"); line.append(...cells.map((cell, index) => { const place = as(rich(el(index ? "td" : "th"), cell.content, block), index ? "cell" : "rowheader"); if (index) place.dataset.label = `${block.columns[index]}: `; else place.scope = "row"; return place; })); return line; }));
      headRow.append(row); table.append(headRow, body); box.append(table);
      node.append(el("figcaption", "", block.caption), box, ...sources(block));
      return node;
    },
    chart: (block) => {
      const node = el("figure", "mag-chart"), rows = el("dl"), most = Math.max(...block.bars.map((bar) => bar.value), 1);
      for (const bar of block.bars) {
        const line = el("div", "mag-bar"), value = el("dd", "", `${bar.value} ${block.unit}`.trim());
        value.style.setProperty("--share", bar.value / most);
        line.append(el("dt", "", bar.label), value); rows.append(line);
      }
      node.append(el("figcaption", "", block.caption), rows, ...sources(block));
      return node;
    },
    figure: (block) => {
      const figure = issue.figures[block.figure], ref = issue.refs[figure.ref], node = el("figure", "mag-figure"), caption = el("figcaption");
      const gone = () => el("p", "mag-figure-gone", "This figure is not shown here. See it in the paper.");
      if (figure.withdrawn) node.append(gone());
      else {
        const image = el("img");
        image.alt = `${figure.label}: ${figure.caption}`; image.width = figure.width; image.height = figure.height; image.decoding = "async";
        // The size is known before the file arrives, so loading a picture never moves the text around it.
        image.style.setProperty("--ratio", figure.width / figure.height); image.style.setProperty("--natural", `${figure.width}px`);
        image.addEventListener("error", () => image.replaceWith(gone()), { once: true });
        image.src = figureUrl(figure.sha256);
        node.append(image);
      }
      const people = ref.authors.length > 3 ? `${ref.authors[0]} et al.` : ref.authors.join(", ");
      caption.append(el("strong", "", figure.label), ` ${figure.caption} `);
      const credit = el("span", "mag-credit", `© ${people.replace(/\.$/, "")}. `);
      credit.append(external(ref.url, "Paper"), " · ", figure.licenseUrl ? external(figure.licenseUrl, figure.license) : figure.license === "permission" ? `Used with permission: ${figure.permission}` : figure.license, ...(figure.cropped ? [" · Cropped"] : []));
      caption.append(credit, cite(figure.ref, block));
      node.append(caption);
      return node;
    },
  };
  for (const block of section.blocks) {
    const node = draw[block.type](block);
    node.id = block.id; node.dataset.block = block.id;
    article.append(node);
  }
  if (section.kind === "references") article.append(...referenceList(issue, numbers));
  return article;
}

const DATE_NAMES = { preprint: "Preprint", accepted: "Accepted", proceedings: "Proceedings", journal: "Journal" };
export const refDates = (ref) => Object.entries(ref.dates).filter(([, date]) => date).map(([kind, date]) => `${DATE_NAMES[kind]} ${date}`).join(" · ");
// Without a venue the kind of source stands in, unless the date already names it: "Preprint 2026-11-01".
const venueAndDates = (ref) => { const dates = refDates(ref), kind = SOURCE_NAMES[ref.sourceType]; return [ref.venue || (dates.startsWith(kind) ? "" : kind), dates]; };
// The page numbers of the quotes belong to this file, which can differ from the published paper.
const versionRead = (ref) => (ref.arxivVersion && ref.sourceUrl ? ["Read as ", external(ref.sourceUrl, `arXiv ${ref.arxiv}${ref.arxivVersion}`), "."] : []);
function referenceList(issue, numbers) {
  const nodes = [];
  for (const [id, number] of numbers) {
    const ref = issue.refs[id], node = el("p", "mag-ref");
    node.id = node.dataset.block = `ref-${id.toLowerCase()}`;
    node.append(`[${number}] ${ref.authors.length > 6 ? `${ref.authors.slice(0, 6).join(", ")} et al` : ref.authors.join(", ").replace(/\.$/, "")}. `, external(ref.url, plainMath(ref.title)), `. ${[...venueAndDates(ref), ref.status === "background" ? "Background" : "", ref.late ? "From an earlier month, listed late" : "", ref.basis === "fulltext" ? "" : `Based on ${ref.basis}`].filter(Boolean).join(" · ")}.`);
    const read = versionRead(ref);
    if (read.length) node.append(" ", ...read);
    nodes.push(node);
  }
  return nodes;
}

function renderCover(issue) {
  const article = el("article", `mag-article mag-cover${issue.cover.title.length + issue.cover.claim.length > 150 ? " mag-cover-long" : ""}`), { cover } = issue;
  const masthead = el("div", "mag-masthead");
  masthead.id = masthead.dataset.block = COVER;
  masthead.append(el("p", "mag-month", monthName(issue.id)), el("p", "mag-kicker", `Cover · ${topicName(cover.topicId)}`), el("h1", "", cover.title), el("p", "mag-standfirst", cover.claim));
  article.append(masthead);
  if (cover.lines.length) { const lines = el("ul", "mag-cover-lines"); lines.append(...cover.lines.map((line) => el("li", "", line))); article.append(lines); }
  const last = new Date(Date.parse(issue.window.to) - 1).toISOString();
  article.append(el("p", "mag-origin", `Papers posted on arXiv or published by a venue from ${dayName(issue.window.from)} to ${dayName(last)}. ${issue.revision ? `Published ${dayName(issue.publishedAt)}, revision ${issue.revision}.` : "Draft, not published."}`));
  if (issue.corrections.length) {
    const notes = el("ul", "mag-corrections");
    notes.append(...issue.corrections.map((item) => el("li", "", `${dayName(item.at)}: ${item.note}`)));
    article.append(el("h2", "", "Corrections"), notes);
  }
  return article;
}

// What a citation opens: the paper, and the passages this place in the issue relies on.
export function renderCitation(issue, refId, { section, block }, actions) {
  const ref = issue.refs[refId], card = el("div", "mag-card");
  const title = el("h2", "", plainMath(ref.title));
  title.id = "mag-card-title";
  card.append(title, el("p", "", ref.authors.length > 12 ? `${ref.authors.slice(0, 12).join(", ")} et al.` : ref.authors.join(", ")),
    el("p", "mag-card-facts", [...(ref.venue ? [ref.venue, SOURCE_NAMES[ref.sourceType]] : []), ...venueAndDates(ref).slice(ref.venue ? 1 : 0), ref.status === "background" ? "Background" : ""].filter(Boolean).join(" · ")));
  const read = versionRead(ref);
  if (read.length) { const line = el("p", "mag-card-facts"); line.append(...read); card.append(line); }
  if (ref.basis !== "fulltext") card.append(el("p", "mag-card-basis", `Based on ${ref.basis}`));
  const uses = (list) => list.filter((item) => item.ref === refId), here = uses(evidenceQuotes(blockEvidence(block)));
  const quotes = here.length ? here : uses(section.blocks.flatMap((item) => evidenceQuotes(blockEvidence(item))));
  const seen = new Set();
  for (const item of quotes) {
    if (seen.has(item.quote)) continue;
    seen.add(item.quote);
    const quote = el("blockquote", "", `“${item.quote}”`);
    quote.append(el("footer", "", item.basis === "abstract" ? "abstract" : `page ${item.page}`));
    card.append(quote);
  }
  for (const item of block.evidence) if (item.kind === "derived" && item.inputs.some((input) => input.evidence.ref === refId)) card.append(el("p", "mag-card-facts", `Calculated: ${item.formula} = ${item.result} (${item.inputs.map((input) => `${input.name} = ${input.value}`).join(", ")})`));
  card.append(actions);
  return card;
}
