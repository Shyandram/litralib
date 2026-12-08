// "Add to map", shared by the paper page (a paper) and the paper view's Notes ("Keep as evidence", a highlight): asks
// only which map and, optionally, under which point (a challenge or claim of that map, as the Storyline files evidence).
// The server checks the map's owner, the point and the map's limits again. All text is set as text.
import { filingPoints } from "./research-storyline-edit.js?v=1";

const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const button = (text, cls, action) => {
  const node = el("button", cls, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
};
const link = (href, text, cls = "") => {
  const node = el("a", cls, text);
  node.href = href;
  return node;
};
const short = (text, limit = 80) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);
const BACKGROUND = "No particular point (Background)";
const types = { challenge: "Challenge", claim: "Claim" };

// container: where the chooser is drawn (its children are replaced). annotationId: a highlight to keep; without one,
// the paper itself is added. help: a sentence shown under the choices. onClose: Cancel / Done. onDone(result): after
// the server kept it (result: { id, question, pointId, … }).
// -> { destroy() }
export function addToMap(container, { api, paperId, annotationId = "", quote = "", toast = () => {}, help = "", submitLabel = "", onClose = () => {}, onDone = () => {} }) {
  void quote;
  let alive = true, request = 0;
  const status = el("p", "paper-notes-status");
  status.setAttribute("role", "status");
  const cancel = button("Cancel", "button ghost", () => { alive = false; onClose(); });
  const actions = (...items) => {
    const row = el("div", "paper-notes-actions");
    row.append(...items);
    return row;
  };
  const field = (text, control) => {
    const label = el("label", "paper-notes-field");
    label.append(el("span", "", text), control);
    return label;
  };
  status.textContent = "Loading your research maps…";
  container.replaceChildren(status);

  void (async () => {
    let maps;
    try { maps = await api("/api/research/workspaces"); }
    catch (error) { if (alive) status.textContent = error.message; return; }
    if (!alive) return;
    if (!maps.length) {
      status.textContent = "You have no research maps yet.";
      container.replaceChildren(status, actions(link(`/research.html?papers=${encodeURIComponent(paperId)}`, "Start a research map", "button"), cancel));
      return;
    }
    const map = el("select");
    for (const item of maps) map.add(new Option(item.question || "Untitled map", item.id));
    const point = el("select"), labels = new Map();
    point.add(new Option(BACKGROUND, ""));
    const submit = button(submitLabel || (annotationId ? "Keep" : "Add"), "button", () => void send());
    // The points of the chosen map: challenges, then claims, in storyline order.
    const loadPoints = async () => {
      const current = ++request;
      point.replaceChildren(new Option(BACKGROUND, ""));
      point.disabled = true;
      try {
        const chosen = await api(`/api/research/workspaces/${encodeURIComponent(map.value)}`);
        if (!alive || current !== request) return;
        labels.clear();
        for (const item of filingPoints(chosen)) {
          labels.set(item.id, item.label);
          point.add(new Option(`${types[item.type]}: ${short(item.label, 120)}`, item.id));
        }
      } catch (error) {
        if (alive && current === request) status.textContent = error.message;
      } finally {
        if (alive && current === request) point.disabled = false;
      }
    };
    map.addEventListener("change", () => { status.textContent = ""; void loadPoints(); });
    const send = async () => {
      submit.disabled = map.disabled = point.disabled = true;
      status.textContent = annotationId ? "Keeping…" : "Adding…";
      const under = point.value ? labels.get(point.value) || "" : "";
      try {
        const body = { paperId, ...(annotationId ? { annotationId } : {}), ...(point.value ? { pointId: point.value } : {}) };
        const result = await api(`/api/research/workspaces/${encodeURIComponent(map.value)}/evidence`, { method: "POST", body });
        if (!alive) return;
        const href = `/research.html?id=${encodeURIComponent(result.id)}${result.pointId ? `&node=${encodeURIComponent(result.pointId)}` : ""}`;
        const where = `“${short(result.question)}”${under ? ` under “${short(under)}”` : ""}`;
        const count = annotationId ? ` · ${result.findings} passage${result.findings === 1 ? "" : "s"}` : "";
        status.replaceChildren(`${annotationId ? "Kept in" : "Added to"} ${where}${count}. `, link(href, "Open map"));
        cancel.textContent = "Done";
        toast(annotationId ? "Kept as evidence" : "Added to map");
        onDone(result);
      } catch (error) {
        if (!alive) return;
        status.textContent = error.message;
        submit.disabled = map.disabled = point.disabled = false;
      }
    };
    const parts = [field("Research map", map), field("Under which point", point)];
    if (help) parts.push(el("p", "paper-notes-help", help));
    status.textContent = "";
    container.replaceChildren(...parts, actions(submit, cancel), status);
    map.focus();
    await loadPoints();
  })();
  return { destroy() { alive = false; request++; } };
}
