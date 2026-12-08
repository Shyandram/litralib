// The paper view's Ask tab: private questions to Pi about this paper, using the existing Pi chat
// (GET/POST /api/papers/:id/pi, polled through /api/pi/jobs/:id). Each answer paragraph the server could
// place on a page carries a p.N link that moves the reader. A passage selected in the PDF can be quoted.
// Starter questions fill the composer; nothing is sent, and no weekly request is used, until Send.
// "/" as the first character opens the fixed skills (ask-skills.js): a chosen skill shows as a chip and is sent as
// its id; /remember saves a preference to the reader's memory and never starts a Pi job.
import { renderMathIn } from "./math-render.js?v=0.31.0-math-3";
import { ASK_QUESTION_LIMIT, answerParagraphs, answerTable, askMessage, parseAskMessage } from "./paper-ask-text.js?v=2026-11-readray-1";
import { ASK_SKILLS, askSkill } from "./ask-skills.js?v=2026-11-readray-1";
import { createPiModelChoice } from "./pi-model-choice.js?v=3";

// The server keeps the first 300 characters of a memory item (src/reading-preferences.mjs MEMORY_TEXT_MAX).
const MEMORY_TEXT_MAX = 300;
const PICK_SKILL = "Pick a skill";

const STARTERS = [
  "What problem does this paper solve, and why does it matter?",
  "Explain the method step by step.",
  "What evidence supports the main claim?",
  "Where does the approach break, and what does it assume?",
];

const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

// onSaveNote({ page, comment }): keeps an answer as a private page note (the paper view's Notes); absent, no button.
export function askPanel({ paper, identity, api, toast, onPage, onSaveNote }) {
  const root = el("div", "paper-ask");
  const intro = el("p", "paper-ask-note", "Questions and answers are private to your account. Pi answers from this paper, and from library papers you bring in with @.");
  const log = el("div", "paper-ask-log");
  log.setAttribute("aria-live", "polite");
  const starters = el("div", "paper-ask-starters");
  starters.setAttribute("role", "group");
  starters.setAttribute("aria-label", "Starter questions");
  const form = el("form", "paper-ask-form");
  const quoteBox = el("div", "paper-ask-quote");
  quoteBox.hidden = true;
  const question = el("textarea", "paper-ask-input");
  question.rows = 3;
  question.maxLength = ASK_QUESTION_LIMIT;
  question.placeholder = "Ask about this paper… (@ brings in another library paper)";
  // Library papers brought in with @ (at most three): chips above the question, and a search to add one.
  const chips = el("div", "paper-ask-papers");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Library papers in this question");
  chips.hidden = true;
  const picker = el("div", "paper-ask-picker");
  picker.hidden = true;
  const search = el("input", "paper-ask-search");
  search.type = "search";
  search.placeholder = "Find a library paper…";
  search.setAttribute("aria-label", "Find a library paper");
  const results = el("ul", "paper-ask-results");
  results.setAttribute("aria-label", "Library papers");
  picker.append(search, results);
  const addPaper = el("button", "button ghost paper-ask-add", "@ Paper");
  addPaper.type = "button";
  addPaper.setAttribute("aria-label", "Bring in a library paper");
  question.setAttribute("aria-label", "Your question");
  // The chosen "/" skill (a chip above the question) and the menu that "/" opens below it.
  const skillBox = el("div", "paper-ask-skill");
  skillBox.hidden = true;
  const skillMenu = el("ul", "ask-skill-menu");
  skillMenu.id = `ask-skill-menu-${paper.id}`;
  skillMenu.setAttribute("role", "listbox");
  skillMenu.setAttribute("aria-label", "Skills");
  skillMenu.hidden = true;
  question.setAttribute("aria-controls", skillMenu.id);
  question.setAttribute("aria-expanded", "false");
  const foot = el("div", "paper-ask-foot");
  const usage = el("span", "paper-ask-usage");
  usage.id = `paper-ask-usage-${paper.id}`;
  const send = el("button", "button primary", "Send");
  send.type = "submit";
  send.setAttribute("aria-describedby", usage.id);
  const cancel = el("button", "button ghost", "Cancel");
  cancel.type = "button";
  cancel.hidden = true;
  foot.append(addPaper, usage, cancel, send);
  // The same personal model preference as the library (Admin default, Luna, Terra, Haiku, Sonnet, Gemini Flash, Gemini Pro, Gemini 4 Hydrogen).
  const models = createPiModelChoice({ identity: () => identity });
  const modelPicker = models.mount({ features: ["ask"], title: "Model for paper questions" });
  form.append(quoteBox, chips, skillBox, question, skillMenu, picker, modelPicker, foot);
  const status = el("p", "paper-ask-status");
  status.setAttribute("role", "status");
  root.append(intro, log, starters, status, form);

  let quote = null, remaining = 0, limit = 0, tokenMode = false, eligible = true, busy = false, jobId = "", loaded = false;
  let papers = [], searchSeq = 0, searchTimer = 0;
  let skill = null, menuItems = [], menuIndex = 0, menuDismissed = false;
  const update = () => {
    const blocked = busy || !loaded || !eligible || (!tokenMode && remaining <= 0);
    const text = question.value.trim();
    // Remember uses no Pi request; compare needs a paper brought in with @; any other skill may go without text.
    send.disabled = skill?.local ? busy || !eligible || !text : blocked || (!text && !skill) || Boolean(skill?.needsPapers && !papers.length);
    question.disabled = busy || !eligible;
    const select = modelPicker.querySelector("select");
    if (select) select.disabled = busy;
    for (const item of starters.querySelectorAll("button")) item.disabled = busy || !eligible;
    addPaper.disabled = busy || !eligible || papers.length >= 3;
    for (const item of [...chips.querySelectorAll("button"), ...skillBox.querySelectorAll("button")]) item.disabled = busy;
    cancel.hidden = !busy;
    usage.textContent = !loaded ? "" : !eligible ? "Pi needs this paper's PDF or a supported online copy."
      : skill?.local ? "Saved to your memory for your own answers · no Pi request"
      : skill?.needsPapers && !papers.length ? "Bring in a library paper with @ to compare."
      : tokenMode ? `${remaining.toLocaleString()} cost units left this week, including grace`
      : `Each question uses 1 of your Pi requests · ${remaining} of ${limit} left this week`;
  };
  const drawQuote = () => {
    quoteBox.replaceChildren();
    quoteBox.hidden = !quote;
    if (!quote) return;
    const text = el("blockquote", "", quote.text);
    const remove = el("button", "button ghost paper-ask-unquote", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove quoted passage");
    remove.addEventListener("click", () => { quote = null; drawQuote(); question.focus(); });
    quoteBox.append(el("span", "paper-ask-quote-page", `Quoting p.${quote.page}`), remove, text);
  };
  const drawPapers = () => {
    chips.replaceChildren(...papers.map((item) => {
      const chip = el("span", "paper-ask-paper", `${item.title}${item.year ? ` (${item.year})` : ""}`);
      const remove = el("button", "paper-ask-paper-remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${item.title}`);
      remove.addEventListener("click", () => { papers = papers.filter((paperItem) => paperItem.id !== item.id); drawPapers(); update(); question.focus(); });
      chip.append(remove);
      return chip;
    }));
    chips.hidden = !papers.length;
  };
  const drawSkill = () => {
    skillBox.replaceChildren();
    skillBox.hidden = !skill;
    question.placeholder = !skill ? "Ask about this paper… (@ brings in another library paper)" : skill.local ? "The preference to remember…" : "Add to the request (optional)…";
    if (!skill) return;
    const chip = el("span", "ask-skill-chip", skill.label);
    const remove = el("button", "ask-skill-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${skill.label}`);
    remove.addEventListener("click", () => { skill = null; drawSkill(); update(); question.focus(); });
    chip.append(remove);
    skillBox.append(chip);
  };
  const closeMenu = () => {
    skillMenu.hidden = true;
    menuItems = [];
    question.setAttribute("aria-expanded", "false");
    question.removeAttribute("aria-activedescendant");
  };
  const pickSkill = (chosen, text = "") => {
    skill = chosen;
    if (status.textContent === PICK_SKILL) status.textContent = "";
    question.value = text;
    closeMenu(); drawSkill(); update();
    question.focus();
  };
  // The menu lists the skills matching what follows the "/" (by id or label); the active one is announced
  // through aria-activedescendant while focus stays in the question.
  const drawMenu = () => {
    const query = question.value.slice(1).toLowerCase();
    menuItems = ASK_SKILLS.filter((item) => item.id.startsWith(query) || item.label.toLowerCase().includes(query));
    if (!menuItems.length) { closeMenu(); return; }
    menuIndex = Math.min(menuIndex, menuItems.length - 1);
    skillMenu.replaceChildren(...menuItems.map((item, index) => {
      const option = el("li", "ask-skill-option");
      option.id = `${skillMenu.id}-${item.id}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(index === menuIndex));
      option.append(el("span", "ask-skill-id", `/${item.id}`), el("span", "ask-skill-label", item.label));
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => pickSkill(item));
      return option;
    }));
    skillMenu.hidden = false;
    question.setAttribute("aria-expanded", "true");
    question.setAttribute("aria-activedescendant", `${skillMenu.id}-${menuItems[menuIndex].id}`);
  };
  question.addEventListener("input", () => {
    if (status.textContent === PICK_SKILL) status.textContent = "";
    if (skill || busy) return closeMenu();
    // "/id " typed or pasted in full becomes the chip at once.
    const typed = /^\/([a-z]+)\s+([\s\S]*)$/.exec(question.value);
    if (typed && askSkill(typed[1])) return pickSkill(askSkill(typed[1]), typed[2]);
    if (!/^\/\S*$/.test(question.value)) { menuDismissed = false; menuIndex = 0; return closeMenu(); }
    if (!menuDismissed) drawMenu();
  });
  question.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && skill && question.selectionStart === 0 && question.selectionEnd === 0) { event.preventDefault(); skill = null; drawSkill(); update(); return; }
    if (skillMenu.hidden) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); menuDismissed = true; closeMenu(); return; }
    // Enter, or Ctrl/Cmd+Enter, picks the highlighted skill; the composer's Ctrl/Cmd+Enter send below never sees it.
    if (event.key === "Enter") { event.preventDefault(); event.stopImmediatePropagation(); pickSkill(menuItems[menuIndex]); return; }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    menuIndex = (menuIndex + (event.key === "ArrowDown" ? 1 : menuItems.length - 1)) % menuItems.length;
    drawMenu();
  });
  const closePicker = (focusQuestion = true) => { picker.hidden = true; searchSeq++; if (focusQuestion) question.focus(); };
  const findPapers = async () => {
    const seq = ++searchSeq;
    try {
      const found = await api(`/api/research/papers?search=${encodeURIComponent(search.value.trim())}`);
      if (seq !== searchSeq) return;
      const shown = found.papers.filter((item) => item.id !== paper.id && !papers.some((chosen) => chosen.id === item.id)).slice(0, 8);
      results.replaceChildren(...shown.map((item) => {
        const row = el("li");
        const choose = el("button", "paper-ask-result", item.title);
        choose.type = "button";
        if (item.year) choose.append(el("span", "paper-ask-result-year", ` ${item.year}`));
        choose.addEventListener("click", () => {
          papers = [...papers, { id: item.id, title: item.title, year: item.year }].slice(0, 3);
          drawPapers(); closePicker(); update();
        });
        row.append(choose);
        return row;
      }));
      if (!shown.length) results.append(el("li", "paper-ask-results-empty", "No other library paper matches."));
    } catch (error) { if (seq === searchSeq) results.replaceChildren(el("li", "paper-ask-results-empty", error.message)); }
  };
  const openPicker = () => {
    if (papers.length >= 3 || busy) return;
    picker.hidden = false;
    search.value = "";
    void findPapers();
    search.focus();
  };
  addPaper.addEventListener("click", () => (picker.hidden ? openPicker() : closePicker()));
  search.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(findPapers, 200); });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePicker(); }
    if (event.key === "Enter") { event.preventDefault(); results.querySelector("button")?.click(); }
    if (event.key === "ArrowDown") { event.preventDefault(); results.querySelector("button")?.focus(); }
  });
  results.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePicker(); return; }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const items = [...results.querySelectorAll("button")], index = items.indexOf(document.activeElement);
    (event.key === "ArrowDown" ? items[index + 1] : index > 0 ? items[index - 1] : search)?.focus();
  });
  // Typing @ at the start of a word opens the search instead.
  question.addEventListener("input", (event) => {
    if (event.data !== "@" || papers.length >= 3) return;
    const at = question.selectionStart - 1;
    if (question.value[at] !== "@" || (at > 0 && !/\s/.test(question.value[at - 1]))) return;
    question.value = question.value.slice(0, at) + question.value.slice(at + 1);
    question.setSelectionRange(at, at);
    openPicker();
  });
  const pageLink = (page) => {
    const link = el("button", "paper-page-marker", `p.${page}`);
    link.type = "button";
    link.setAttribute("aria-label", `Show page ${page}`);
    link.addEventListener("click", () => onPage(page));
    return link;
  };
  // One answer paragraph: text, or a markdown table (with any text around it). Cells are plain text.
  const answerNodes = (text) => {
    const table = answerTable(text);
    if (!table) return [el("p", "", text)];
    const frame = el("div", "paper-ask-table-scroll");
    frame.tabIndex = 0;
    frame.setAttribute("role", "region");
    frame.setAttribute("aria-label", "Table in Pi's answer");
    const node = el("table", "paper-ask-table"), head = el("tr"), thead = el("thead"), tbody = el("tbody");
    for (const cell of table.headers) head.append(el("th", "", cell));
    thead.append(head);
    for (const cells of table.rows) {
      const row = el("tr");
      for (const cell of cells) row.append(el("td", "", cell));
      tbody.append(row);
    }
    node.append(thead, tbody);
    frame.append(node);
    return [...(table.before ? [el("p", "", table.before)] : []), frame, ...(table.after ? answerNodes(table.after) : [])];
  };
  const drawMessages = (messages = []) => {
    log.replaceChildren(...messages.map((message) => {
      const item = el("article", `paper-ask-message ${message.role === "assistant" ? "answer" : "question"}`);
      item.append(el("strong", "paper-ask-who", message.role === "assistant" ? "Pi" : "You"));
      if (message.role === "assistant") {
        const pages = Array.isArray(message.pages) ? message.pages : [];
        const paragraphs = answerParagraphs(message.content);
        paragraphs.forEach((text, index) => {
          const nodes = answerNodes(text);
          if (Number.isInteger(pages[index]) && pages[index] > 0) {
            const last = nodes.at(-1);
            if (last.tagName === "P") last.append(" ", pageLink(pages[index]));
            else { const marker = el("p"); marker.append(pageLink(pages[index])); nodes.push(marker); }
          }
          item.append(...nodes);
        });
        // Keep the answer: a page note on its first cited page, marked as Pi's words, for the reader to edit and save.
        if (onSaveNote) {
          const page = pages.find((value) => Number.isInteger(value) && value > 0) || 0;
          const keep = el("button", "button ghost paper-ask-keep", "Save to notes");
          keep.type = "button";
          keep.setAttribute("aria-label", "Save this answer as a page note");
          keep.addEventListener("click", () => onSaveNote({ page, comment: `Pi (Ask): ${paragraphs.join("\n\n")}` }));
          item.append(keep);
        }
      } else {
        const asked = parseAskMessage(message.content);
        if (asked.papers.length) item.append(el("p", "paper-ask-with", `With ${asked.papers.join("; ")}`));
        if (asked.quote) {
          const cited = el("blockquote", "", asked.quote.text);
          cited.append(" ", pageLink(asked.quote.page));
          item.append(cited);
        }
        const used = asked.skill ? askSkill(asked.skill) : null;
        if (used) item.append(el("p", "paper-ask-skill-used", used.label));
        if (asked.question || !used) item.append(el("p", "", asked.question));
      }
      return item;
    }));
    starters.hidden = messages.length > 0;
    renderMathIn(log, api);
  };
  for (const text of STARTERS) {
    const starter = el("button", "paper-ask-starter", text);
    starter.type = "button";
    starter.addEventListener("click", () => { question.value = text; update(); question.focus(); });
    starters.append(starter);
  }
  const load = async () => {
    const data = await api(`/api/papers/${paper.id}/pi`);
    loaded = true;
    eligible = data.eligible !== false;
    remaining = data.usage?.remaining ?? 0;
    limit = data.usage?.limit ?? 0;
    tokenMode = data.usage?.mode === "tokens";
    drawMessages(data.messages);
    update();
    return data;
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // "/id" typed in full and sent without picking it from the menu still means that skill (and /remember stays local).
    const typed = !skill && !busy && /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(question.value.trim());
    if (typed && askSkill(typed[1])) pickSkill(askSkill(typed[1]), typed[2] ?? "");
    // A partial "/cri" is never sent to Pi as a question: reopen the menu filtered to it instead.
    else if (!skill && !busy && /^\/\S*$/.test(question.value.trim())) {
      question.value = question.value.trim();
      menuDismissed = false; menuIndex = 0;
      drawMenu();
      status.textContent = PICK_SKILL;
      question.focus();
      return;
    }
    if (busy || send.disabled) return;
    const text = question.value.trim();
    // Remember: saved to the reader's memory, no Pi job and no request used.
    if (skill?.local) {
      busy = true; update();
      try {
        await api("/api/reading-preferences/memory", { method: "POST", body: { text } });
        toast(text.length > MEMORY_TEXT_MAX ? `Remembered (first ${MEMORY_TEXT_MAX} characters)` : "Remembered");
        question.value = ""; skill = null; drawSkill();
      } catch (error) { toast(error.message, true); }
      finally { busy = false; update(); question.focus(); }
      return;
    }
    const message = askMessage(question.value, quote, papers, skill?.id ?? "");
    busy = true; update();
    status.textContent = "Sending…";
    try {
      const modelChoice = models.value();
      let job = await api(`/api/papers/${paper.id}/pi`, { method: "POST", body: { action: "ask", message, ...(skill ? { skill: skill.id } : {}), ...(papers.length ? { contextPaperIds: papers.map((item) => item.id) } : {}), ...(modelChoice && modelChoice !== "default" ? { modelChoice } : {}) } });
      jobId = job.id;
      while (["queued", "running"].includes(job.status)) {
        status.textContent = job.status === "queued" ? "Waiting for Pi…" : "Pi is reading the paper…";
        await new Promise((resolve) => setTimeout(resolve, 1500));
        job = await api(`/api/pi/jobs/${jobId}`);
      }
      if (job.status === "failed") throw new Error(job.error || "Pi could not answer.");
      if (job.status === "cancelled") status.textContent = "Question cancelled.";
      else { status.textContent = ""; question.value = ""; quote = null; drawQuote(); skill = null; drawSkill(); papers = []; drawPapers(); closePicker(false); }
    } catch (error) {
      status.textContent = error.message;
      toast(error.message, true);
    } finally {
      jobId = ""; busy = false;
      await load().catch(() => {});
      update();
    }
  });
  cancel.addEventListener("click", async () => {
    if (!jobId) return;
    try { await api(`/api/pi/jobs/${jobId}`, { method: "DELETE" }); } catch (error) { toast(error.message, true); }
  });
  question.addEventListener("input", update);
  question.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); }
  });
  update();
  load().catch((error) => { status.textContent = error.message; });
  api("/api/pi/usage?limit=1").then((usage) => { if (Object.hasOwn(usage, "canChooseModel")) models.update(usage); }).catch(() => {});
  return {
    element: root,
    // A passage selected in the PDF: shown above the composer and sent with the next question.
    quote(passage) {
      quote = passage;
      drawQuote();
      question.focus();
    },
  };
}
