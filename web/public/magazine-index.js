// The Complete Index: every paper an issue's sources found, by topic and kind of source, with no comment from the AI.
import { plainMath } from "./math-policy.js?v=0.31.0-math-3";
import { SOURCE_NAMES, button, el, external, link, monthName, topicName } from "./magazine-render.js?v=1";

const BATCH = 200;
const STATUS = { complete: "Complete", partial: "Partial", failed: "Failed", "not-queried": "Not queried" };
const number = (value) => value.toLocaleString("en");
const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export async function showIndex({ main, id, which, api }) {
  const [{ index }, { issue }] = await Promise.all([api(`/api/magazine/${id}/index${which}`), api(`/api/magazine/${id}${which}`)]);
  document.title = `Complete Index · Magazine ${id}`;
  document.body.classList.add("mag-index-page");
  const topics = [...new Set(issue.sections.map((section) => section.topicId).filter(Boolean))], types = Object.keys(SOURCE_NAMES);
  const rank = (topic) => (topics.includes(topic) ? topics.indexOf(topic) : topics.length);
  const papers = index.papers.map((paper) => ({ ...paper, words: fold(`${paper.title} ${paper.authors.join(" ")} ${paper.venue} ${topicName(paper.topicId)}`) }))
    .sort((a, b) => rank(a.topicId) - rank(b.topicId) || a.topicId.localeCompare(b.topicId) || types.indexOf(a.sourceType) - types.indexOf(b.sourceType) || b.date.localeCompare(a.date) || a.title.localeCompare(b.title));

  const page = el("div", "mag-index"), head = el("header"), count = el("p", "mag-index-count"), list = el("div", "mag-index-list");
  count.setAttribute("role", "status");
  head.append(link(`/magazine/${id}${which}`, "Back to the issue"), el("h1", "", "Complete Index"), el("p", "mag-index-about", `${monthName(id)}. Every paper kept from the sources below, without comment from an editor or an AI model.`));
  const sources = el("dl", "mag-index-sources");
  for (const source of index.sources) {
    const row = el("div"), facts = source.status === "not-queried" ? [] : [`${number(source.found)} found`, `${number(source.duplicates)} repeated`, `${number(source.excluded)} set aside`];
    row.append(el("dt", "", source.name), el("dd", "", [STATUS[source.status], ...facts].join(" · ") + (source.note ? `. ${source.note}` : "")));
    sources.append(row);
  }
  const search = el("input", "mag-index-search");
  Object.assign(search, { type: "search", placeholder: "Title, author, venue or topic", autocomplete: "off" });
  search.setAttribute("aria-label", "Search this list");
  const more = button("Show more", "button ghost", () => draw());
  page.append(head, sources, search, count, list, more);

  let found = papers, shown = 0, group = "";
  function draw() {
    for (const paper of found.slice(shown, shown + BATCH)) {
      const [topic, type] = group.split("/");
      if (paper.topicId !== topic) list.append(el("h2", "", topicName(paper.topicId)));
      if (paper.topicId !== topic || paper.sourceType !== type) list.append(el("h3", "", SOURCE_NAMES[paper.sourceType]));
      group = `${paper.topicId}/${paper.sourceType}`;
      const row = el("article", "mag-index-row"), facts = el("p", "mag-index-facts", [paper.venue, paper.date && `${paper.dateKind} ${paper.date}`].filter(Boolean).join(" · "));
      if (paper.retracted) facts.append(" · ", el("strong", "", "Retracted"));
      if (paper.peerReview !== "yes") facts.append(" · ", el("span", "", "Not verified as peer reviewed"));
      row.append(external(paper.url, plainMath(paper.title)), el("p", "", paper.authors.length > 6 ? `${paper.authors.slice(0, 6).join(", ")} et al.` : paper.authors.join(", ")), facts);
      list.append(row);
    }
    shown = Math.min(found.length, shown + BATCH);
    more.hidden = shown >= found.length;
  }
  function filter() {
    const wanted = fold(search.value).split(/\s+/).filter(Boolean);
    found = wanted.length ? papers.filter((paper) => wanted.every((word) => paper.words.includes(word))) : papers;
    shown = 0; group = "";
    list.replaceChildren(...(found.length ? [] : [el("p", "", "No paper has all of these words.")]));
    count.textContent = wanted.length ? `${number(found.length)} of ${number(papers.length)} papers` : `${number(papers.length)} papers`;
    draw();
  }
  search.addEventListener("input", filter);
  filter();
  main.replaceChildren(page);
  main.setAttribute("aria-busy", "false");
}
