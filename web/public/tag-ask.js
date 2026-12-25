// Ask these papers: one question across the papers of a tag (or the whole library), answered from their evidence.
// A side panel that slides in from the right. It uses the research flow: retrieve the passages (free), then one cited
// AI answer (1 Pi request), and lists each claim with its sources: the paper title, then p.N into the reader.
import { arrive, depart } from "./workspace-motion.js?v=4-shadow";
import { paperViewHref } from "./paper-view.js?v=2026-11-readray-1";

export const TAG_ASK_STARTERS = Object.freeze(["Compare their research gaps", "Which methods do they share?", "Where do their results disagree?"]);
const pending = (job) => ["queued", "running"].includes(job?.status);
const el = (tag, className = "", text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};

let open = null;

// scope: { tag?: "public:<name>" | "private:<name>" | "shared:<id>", name }; no tag means the whole library.
export function openTagAsk({ scope = {}, api, toast = () => {} }) {
  open?.close({ focus: false });
  const opener = document.activeElement;
  // fullText: also search the papers' PDF pages, so claims can cite p.N.
  const body = { fullText: true, ...(scope.tag ? { scope: { tag: scope.tag } } : {}) };
  let job = null, timer = 0, active = true;

  const panel = el("aside", "tag-ask");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Ask these papers");
  panel.tabIndex = -1;
  const head = el("header", "tag-ask-head");
  const title = el("div", "tag-ask-title");
  title.append(el("h2", "", "Ask these papers"), el("span", "tag-ask-scope", scope.tag ? `@${scope.name}` : "Whole library"));
  const close = el("button", "tag-ask-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => controller.close());
  head.append(title, close);

  const starters = el("div", "tag-ask-starters");
  const form = el("form", "tag-ask-form");
  const input = el("textarea");
  input.name = "question";
  input.rows = 3;
  input.maxLength = 800;
  input.placeholder = "Ask a question about these papers";
  input.setAttribute("aria-label", "Question about these papers");
  for (const text of TAG_ASK_STARTERS) {
    const starter = el("button", "tag-ask-starter", text);
    starter.type = "button";
    starter.addEventListener("click", () => { input.value = text; input.focus(); });
    starters.append(starter);
  }
  const submit = el("button", "button primary tag-ask-submit", "Ask · 1 Pi request");
  submit.type = "submit";
  form.append(input, submit);
  const status = el("p", "tag-ask-status");
  status.setAttribute("role", "status");
  const answer = el("section", "tag-ask-answer");
  panel.append(head, starters, form, status, answer);

  const say = (text) => { if (active) status.textContent = text; };
  form.addEventListener("submit", (event) => { event.preventDefault(); void ask(); });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); } });
  panel.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); controller.close(); } });

  async function ask() {
    const question = input.value.trim();
    if (!question) { input.focus(); say("Enter a question first."); return; }
    if (pending(job)) return;
    // Disabling the focused button would drop focus out of the panel (and Escape with it): keep it in the panel.
    if (document.activeElement === submit) panel.focus({ preventScroll: true });
    submit.disabled = true;
    answer.replaceChildren();
    say("Finding passages in these papers…");
    try {
      const found = await api("/api/research/retrieve", { method: "POST", body: { question, ...body } });
      if (!active) return;
      if (!found.evidence.length) { say("No passages in these papers match that question. Try more specific terms."); return; }
      if (!found.canSynthesize) { say("AI answers need Pi question access."); return; }
      const papers = new Set(found.evidence.map((item) => item.evidence.paperId)).size;
      say(`${found.evidence.length} passage${found.evidence.length === 1 ? "" : "s"} from ${papers} paper${papers === 1 ? "" : "s"}${found.meta.truncated ? " (search coverage is limited)" : ""} · Writing a cited answer…`);
      job = await api("/api/research/answers", { method: "POST", body: { question, ...body } });
      // Closed while the request was in flight: close() had no job to cancel yet, so cancel it now.
      if (!active && pending(job)) void api(`/api/research/answers/${job.id}`, { method: "DELETE" }).catch(() => {});
      if (active) poll();
    } catch (error) {
      say(error.message);
    } finally {
      if (active && !pending(job)) submit.disabled = false;
    }
  }

  async function poll() {
    if (!active || !pending(job)) return;
    try { job = await api(`/api/research/answers/${job.id}`); }
    catch (error) { job = null; say(error.message); submit.disabled = false; return; }
    if (!active) return;
    if (pending(job)) { timer = setTimeout(poll, 900); return; }
    submit.disabled = false;
    render();
  }

  function sources(claim) {
    const list = el("ul", "tag-ask-sources");
    const seen = new Set();
    for (const id of claim.evidenceIds) {
      const item = job.retrieval.evidence.find((entry) => entry.id === id);
      if (!item) continue;
      const paperId = item.evidence.paperId, page = Number(item.evidence.source?.page) || 0;
      if (seen.has(`${paperId}:${page}`)) continue;
      seen.add(`${paperId}:${page}`);
      const entry = el("li");
      const paper = el("a", "tag-ask-paper", item.title || "Untitled paper");
      paper.href = paperViewHref(paperId);
      entry.append(paper);
      if (page > 0) {
        const marker = el("a", "tag-ask-page", `p.${page}`);
        marker.href = paperViewHref(paperId, page);
        marker.title = `Open page ${page}`;
        entry.append(" ", marker);
      }
      list.append(entry);
    }
    return list;
  }

  function render() {
    answer.replaceChildren();
    if (job.status !== "completed") { say(job.message || job.error || `Answer ${job.status}.`); return; }
    say("AI answer · check each claim against its sources.");
    for (const claim of job.answer.claims) {
      const item = el("article", "tag-ask-claim");
      item.append(el("p", "", claim.text), sources(claim));
      answer.append(item);
    }
    if (job.answer.uncertainties.length) {
      const more = el("section", "tag-ask-uncertainties");
      more.append(el("h3", "", "Uncertainties and next checks"));
      for (const text of job.answer.uncertainties) more.append(el("p", "", text));
      answer.append(more);
    }
  }

  const controller = {
    scopeKey: scope.tag ?? "",
    close({ focus = true } = {}) {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      // Leaving cancels a pending answer, as the research workbench does.
      if (pending(job)) {
        void api(`/api/research/answers/${job.id}`, { method: "DELETE" }).catch(() => {});
        toast("Answer cancelled. Cancelled requests still count.");
      }
      void depart(panel, "right");
      panel.remove();
      if (open === controller) open = null;
      if (focus && opener?.isConnected) opener.focus({ preventScroll: true });
    },
  };
  open = controller;
  document.body.append(panel);
  arrive(panel, "right");
  input.focus({ preventScroll: true });
  return controller;
}
