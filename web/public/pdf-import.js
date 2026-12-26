// Drop PDFs into the library (or choose them): each file is sent on its own to /api/papers/import-pdf, which works
// out the paper, and one dialog lists what happened to every file. A file that fails never stops the others.
const el = (tag, className = "", text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};
const button = (text, className, run) => { const item = el("button", className, text); item.type = "button"; item.addEventListener("click", run); return item; };
const isPdf = (file) => file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
const OUTCOMES = {
  waiting: ["Waiting", ""], working: ["Importing…", ""],
  imported: ["Imported", "Details filled in from the paper's record."],
  attached: ["PDF added", "The paper was already here without a PDF."],
  skipped: ["Skipped", "Already in the library with a PDF."],
  review: ["Needs you", "Saved, but the paper could not be identified for certain."],
  failed: ["Not imported", ""], stopped: ["Stopped", "Not sent."],
};

// The whole page accepts files while enabled() is true; dragging papers onto tags is not a file drag.
// Where files cannot be imported, dropping them does nothing: the browser would open the PDF in place of the page.
export function installPdfDrop({ enabled, onFiles }) {
  const overlay = el("div", "pdf-drop-overlay");
  overlay.hidden = true;
  overlay.append(el("strong", "", "Drop PDFs to import"), el("span", "", "Each paper is recognised from its first page"));
  document.body.append(overlay);
  const carriesFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
  let leaving = 0;
  const hide = () => { clearTimeout(leaving); overlay.hidden = true; };
  window.addEventListener("dragover", (event) => {
    if (!carriesFiles(event) || event.target.closest?.("input[type=file]")) return;
    event.preventDefault();
    if (!enabled()) { event.dataTransfer.dropEffect = "none"; return; }
    event.dataTransfer.dropEffect = "copy";
    overlay.hidden = false;
    // dragover repeats while the files are over the page; when it stops, they have left.
    clearTimeout(leaving);
    leaving = setTimeout(hide, 400);
  });
  window.addEventListener("drop", (event) => {
    if (!carriesFiles(event) || event.target.closest?.("input[type=file]")) return;
    event.preventDefault();
    hide();
    if (!enabled()) return;
    const files = [...event.dataTransfer.files];
    if (files.length) onFiles(files);
  });
}

// tagName: shown when the papers also get the tag being viewed. onImported(papers): after the last file, with the
// papers that were added or got a PDF; it resolves to a note for the summary line, or "". onReview(row, settle): let the
// person choose the paper, then settle(outcome, paper) updates the row; the list stays open for the other files.
export function importPdfs({ files, api, maxBytes, tagName = "", onImported, onReview }) {
  const rows = files.map((file) => {
    const tooBig = file.size > maxBytes;
    return { file, state: !isPdf(file) || tooBig ? "failed" : "waiting", reason: !isPdf(file) ? "Not a PDF." : tooBig ? `Larger than ${Math.round(maxBytes / 1024 / 1024)} MB.` : "", result: null };
  });
  const dialog = el("dialog", "modal pdf-import-dialog");
  dialog.setAttribute("aria-labelledby", "pdf-import-title");
  const head = el("div", "modal-head"), title = el("div");
  const heading = el("h2", "", "Import PDFs");
  heading.id = "pdf-import-title";
  title.append(el("p", "eyebrow", tagName ? `Tag: ${tagName}` : "Library"), heading);
  const close = button("×", "icon-button", () => dialog.close());
  close.setAttribute("aria-label", "Close");
  head.append(title, close);
  const status = el("p", "pdf-import-status");
  status.setAttribute("role", "status");
  const list = el("ul", "pdf-import-list");
  let stopping = false, running = true, note = "";
  const stop = button("Stop", "button ghost", () => { stopping = true; stop.disabled = true; });
  const foot = el("div", "modal-actions");
  foot.append(stop);
  dialog.append(head, status, list, foot);

  const count = (...states) => rows.filter((row) => states.includes(row.state)).length;
  const summary = () => [["imported", "imported"], ["attached", "got a PDF"], ["skipped", "skipped"], ["review", "to review"], ["failed", "not imported"], ["stopped", "stopped"]]
    .filter(([state]) => count(state)).map(([state, words]) => `${count(state)} ${words}`).join(" · ");
  const drawRow = (row) => {
    const [label, detail] = OUTCOMES[row.state];
    const item = el("li", "pdf-import-row");
    item.dataset.state = row.state;
    const text = el("div", "pdf-import-text");
    const paper = row.result?.paper;
    if (paper) {
      // A new tab, so that the list with the remaining reviews is not lost.
      const link = el("a", "pdf-import-paper", paper.title);
      link.href = `/#paper=${paper.id}`; link.target = "_blank"; link.rel = "noopener";
      text.append(link);
    } else text.append(el("strong", "", row.file.name));
    text.append(el("span", "", [paper ? row.file.name : "", row.reason || detail].filter(Boolean).join(" · ")));
    item.append(el("span", "pdf-import-badge", label), text);
    if (row.state === "review") item.append(button(row.result.candidates.length ? "Choose match" : "Edit details", "button ghost", () => onReview({ file: row.file, ...row.result }, (outcome, chosen) => {
      row.state = outcome; row.result = { ...row.result, outcome, paper: chosen };
      drawRow(row); drawStatus();
    })));
    row.element?.replaceWith(item);
    row.element = item;
    return item;
  };
  const drawStatus = () => {
    const done = rows.length - count("waiting", "working");
    status.textContent = running ? `${done} of ${rows.length} done` : `${summary()}${note ? ` · ${note}` : ""}`;
    stop.hidden = !running;
  };
  list.append(...rows.map(drawRow));
  drawStatus();
  document.body.append(dialog);
  dialog.showModal();

  const finished = (async () => {
    for (const row of rows) {
      if (row.state !== "waiting") continue;
      if (stopping) { row.state = "stopped"; drawRow(row); continue; }
      row.state = "working"; drawRow(row); drawStatus();
      try {
        row.result = await api("/api/papers/import-pdf", { method: "POST", headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(row.file.name) }, body: row.file });
        row.state = row.result.outcome;
      } catch (error) { row.state = "failed"; row.reason = error.message; }
      drawRow(row); drawStatus();
    }
    try { note = await onImported(rows.filter((row) => ["imported", "attached", "review"].includes(row.state)).map((row) => row.result.paper)) || ""; }
    catch (error) { note = error.message; }
    running = false;
    drawStatus();
    return { summary: summary(), open: dialog.open };
  })();
  // Closing only hides the list: the import goes on, and the caller reports the result.
  dialog.addEventListener("close", () => void finished.finally(() => { if (!dialog.open) dialog.remove(); }));
  return finished;
}
