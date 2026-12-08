// The About view's paper variants (public/paper-about.js): Short derived locally, with no AI request, from whichever
// Default is shown, plus the copy for the generate buttons and labels. No DOM here, so it runs under node --test.
import { languageLabel } from "./reading-languages.js?v=2026-11-readray-1";

export const NOTE_LENGTHS = [
  { id: "short", label: "Short" },
  { id: "default", label: "Default" },
  { id: "long", label: "Long" },
  { id: "easy", label: "Easy" },
];
export const PAPER_RELATED_WORK_LABEL = "From the paper's own related work";
// The research prompt (src/paper-variant-prompts.mjs) tells the model background and caveats are shown with this label.
export const GENERAL_KNOWLEDGE_LABEL = "From general knowledge, not this paper; check before citing";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const texts = (value) => (Array.isArray(value) ? value : value ? [value] : []).map(clean);
const page = (value) => Number.isInteger(value) && value > 0 ? value : 0;

// Short with page markers: the tldr and, from a note (it has sections), the first point of its first three sections,
// or, from an insight summary, its first three results. `pages` is the matching { tldr, sections } or { results }.
export function shortNoteItems(content, pages = {}) {
  if (!content || typeof content !== "object") return { tldr: { text: "", page: 0 }, points: [] };
  const tldr = { text: clean(content.tldr), page: page(pages?.tldr) };
  const points = Array.isArray(content.sections)
    ? content.sections.slice(0, 3).map((section, index) => ({ text: texts(section?.points)[0] ?? "", page: page(pages?.sections?.[index]?.[0]) }))
    : texts(content.results).map((text, index) => ({ text, page: page(pages?.results?.[index]) })).filter((item) => item.text).slice(0, 3);
  return { tldr, points: points.filter((item) => item.text) };
}

export function shortNote(content) {
  const { tldr, points } = shortNoteItems(content);
  return { tldr: tldr.text, points: points.map((item) => item.text) };
}

// "Write the Long version · 1 AI request"; a Default in another language is "Write in 繁體中文 · 1 AI request".
export function noteGenerateLabel(style, language = "en") {
  if (style === "default") return `Write in ${languageLabel(language) ?? language} · 1 AI request`;
  return `Write the ${NOTE_LENGTHS.find((item) => item.id === style)?.label ?? style} version · 1 AI request`;
}

export const noteKey = (style, language) => `note:${style}:${language}`;
export const researchKey = (language) => `research:${language}`;
