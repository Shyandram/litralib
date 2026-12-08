// Paper view, Notes tab: this account's private highlights and page notes for the open document (the reader's
// own annotation panel, docked here), and "Keep as evidence", which puts a highlighted passage into one of the
// account's research maps, optionally under one of its points (add-to-map.js). The server checks the highlight,
// the map's owner, the point and the map's limits again.
import { addToMap } from "./add-to-map.js?v=2";
import { projectPicker } from "./project-picker.js?v=2";
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const short = (text, limit = 220) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);

export function notesPanel({ paper, api, toast }) {
  const element = el("div", "paper-notes");
  const keep = el("section", "paper-notes-keep");
  keep.hidden = true;
  keep.setAttribute("aria-label", "Keep as evidence");
  // The reader mounts its annotation panel here when the PDF opens, and removes it when the reader closes.
  const host = el("div", "paper-notes-host");
  host.append(el("p", "paper-notes-empty", "Your private highlights and page notes for this document appear here once the PDF opens."));
  element.append(keep, host);

  let chooser = null;
  function chooseTopic(item) {
    const section = el("details", "paper-notes-project");
    section.append(el("summary", "", "Save to a research topic"));
    const form = el("form", "settings-form");
    for (const [key, name] of [["project", "Root topic"], ["topic", "Research topic"]]) {
      const label = el("label", "", name);
      const select = el("select");
      select.name = key;
      label.append(select);
      form.append(label);
    }
    const message = el("p");
    message.dataset.projectMessage = "";
    message.setAttribute("role", "status");
    const start = el("a", "", "Create a research topic");
    start.href = "/projects";
    start.dataset.newProject = "";
    start.hidden = true;
    const submit = el("button", "button primary", "Save passage");
    submit.type = "submit";
    submit.disabled = true;
    form.append(message, start, submit);
    section.append(form);
    const load = projectPicker(form, {
      api, save: async (projectId, topicId) => {
        await api(`/api/projects/${projectId}/topics/${topicId}/evidence`, {
          method: "POST", body: { paperId: paper.id, annotationId: item.id },
        });
        toast("Passage saved to the research topic");
      },
    });
    let loaded = false;
    section.addEventListener("toggle", () => {
      if (section.open && !loaded) { loaded = true; void load(); }
    });
    return section;
  }
  // The highlight's title, quote and help stay here; which map and which point are asked by the shared chooser.
  function choose(item) {
    chooser?.destroy();
    keep.hidden = false;
    const body = el("div", "paper-notes-chooser");
    keep.replaceChildren(el("h3", "paper-notes-keep-title", "Keep as evidence"), el("blockquote", "paper-notes-quote", short(item.quote)), chooseTopic(item), body);
    keep.scrollIntoView?.({ block: "nearest" });
    chooser = addToMap(body, {
      api, paperId: paper.id, annotationId: item.id, quote: item.quote, toast,
      help: "The passage is kept as Unresolved with its page and PDF version; your comment becomes its note.",
      onClose: () => { chooser?.destroy(); chooser = null; keep.hidden = true; keep.replaceChildren(); },
      // The Notes list shows where each highlight is kept; ask it to look again.
      onDone: () => host.dispatchEvent(new CustomEvent("litralib-kept")),
    });
  }
  return { element, host, keep: choose };
}
