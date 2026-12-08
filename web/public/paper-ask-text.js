// Text shapes shared by the paper view's Ask tab and the server: how an answer splits into paragraphs
// (each can carry a [p.N] marker), how a question quotes a passage selected in the PDF, and how a "/" skill is
// written into the question ("/critique Why linear?").
import { askSkill, skillQuestion } from "./ask-skills.js?v=2026-11-readray-1";

export const ASK_QUOTE_LIMIT = 1500;
export const ASK_QUESTION_LIMIT = 2000;

export function answerParagraphs(text) {
  return String(text ?? "").split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
}

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const QUOTED = /^Passage from p\.([1-9]\d{0,4}):\n> ([^\n]*)\n\n([\s\S]+)$/;

const WITH_PAPERS = /^With library papers: ([^\n]+)\n\n([\s\S]+)$/;
const TITLE_LIMIT = 120;

// The message Pi receives and the history keeps. The quote is cut so quote, question and up to three
// library-paper titles (brought in with @) always fit the 4,000-character cap. A skill id leads the question
// ("/critique" alone when nothing was typed), so the message always parses back.
export function askMessage(question, quote = null, papers = [], skillId = "") {
  const typed = String(question ?? "").trim().slice(0, ASK_QUESTION_LIMIT);
  const asked = skillId ? `/${skillId}${typed ? ` ${typed}` : ""}` : typed;
  const passage = clean(quote?.text);
  let message = asked;
  if (passage && Number.isInteger(quote?.page) && quote.page >= 1) {
    const cut = passage.length > ASK_QUOTE_LIMIT ? `${passage.slice(0, ASK_QUOTE_LIMIT - 1).trimEnd()}…` : passage;
    message = `Passage from p.${quote.page}:\n> ${cut}\n\n${asked}`;
  }
  const titles = papers.slice(0, 3).map((paper) => clean(paper?.title).replaceAll(";", ",")).filter(Boolean).map((title) => title.length > TITLE_LIMIT ? `${title.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : title);
  return titles.length ? `With library papers: ${titles.join("; ")}\n\n${message}` : message;
}

const SKILL = /^\/([a-z]+)(?:\s+([\s\S]*))?$/;
// The question's leading "/id" when id is a known skill: { skill, text }.
function skillPart(question) {
  const match = SKILL.exec(question);
  return match && askSkill(match[1]) ? { skill: match[1], text: (match[2] ?? "").trim() } : null;
}

// Splits a message into its lead (the library-papers and quoted-passage lines) and the question after it.
function splitAsk(text) {
  const withPapers = WITH_PAPERS.exec(text);
  const rest = withPapers ? withPapers[2] : text;
  const match = QUOTED.exec(rest);
  const question = match ? match[3] : rest;
  return { withPapers, match, lead: text.slice(0, text.length - question.length), question };
}

export function parseAskMessage(content) {
  const { withPapers, match, question } = splitAsk(String(content ?? ""));
  const papers = withPapers ? withPapers[1].split("; ").filter(Boolean) : [];
  const skilled = skillPart(question);
  const asked = skilled ? { question: skilled.text, skill: skilled.skill } : { question };
  return match ? { papers, quote: { page: Number(match[1]), text: match[2] }, ...asked } : { papers, quote: null, ...asked };
}

// A question asked with a skill: the message the history keeps ("/id text" in the question, "/id" alone when
// nothing was typed) and the one Pi answers (the typed text, or the skill's label). A leading "/id" of the same
// skill is not repeated.
export function skillMessages(content, skill) {
  const { lead, question } = splitAsk(String(content ?? "").trim());
  const skilled = skillPart(question);
  const text = skilled?.skill === skill.id ? skilled.text : question.trim();
  return { stored: `${lead}/${skill.id}${text ? ` ${text}` : ""}`, question: `${lead}${skillQuestion(skill, text)}` };
}

// A markdown table inside one answer paragraph: { before, headers, rows, after } (the text around it), or null.
// Every row has as many cells as the header.
const TABLE_ROW = /^\s*\|.*\|/;
// Tested against the trimmed line; every \s* sits next to a literal "|", so a long run of spaces cannot backtrack
// quadratically.
const TABLE_RULE = /^\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*(?:\s*\|)?$/;
const isTableRule = (line) => TABLE_RULE.test(line.trim());
const tableCells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.replaceAll("\\|", "|").trim());
export function answerTable(block) {
  const lines = String(block ?? "").split("\n");
  const start = lines.findIndex((line, index) => TABLE_ROW.test(line) && isTableRule(lines[index + 1] ?? ""));
  if (start < 0) return null;
  let end = start + 2;
  while (end < lines.length && TABLE_ROW.test(lines[end])) end++;
  const headers = tableCells(lines[start]);
  const rows = lines.slice(start + 2, end).map((line) => { const cells = tableCells(line); return headers.map((_, index) => cells[index] ?? ""); });
  return { before: lines.slice(0, start).join("\n").trim(), headers, rows, after: lines.slice(end).join("\n").trim() };
}
