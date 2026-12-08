const STANCE = [
  ["unresolved", "Unresolved"], ["supports", "Supports"], ["challenges", "Challenges"], ["background", "Background"],
];
const KIND = [
  ["claim", "Claim"], ["counterargument", "Counterargument"], ["experiment", "Experiment"], ["answer", "Working answer"], ["next-step", "Next step"],
];

export function createProjectNotesViews({ api, node, button, input, link, options }) {
  function exports(base, descendants) {
    const actions = node("div", "", "project-controls");
    for (const [label, format, selection] of [["Download Markdown", "markdown", "cited"], ["BibTeX for cited papers", "bibtex", "cited"], ["BibTeX for included papers", "bibtex", "included"]]) {
      const download = link(label, `${base}/export?${new URLSearchParams({ format, selection, descendants: descendants ? "1" : "0" })}`);
      download.download = "";
      actions.append(download);
    }
    actions.append(link("Open Writer", "/writing.html"));
    return actions;
  }

  function evidenceView({ evidence, projectBase, topicBase, descendants }) {
    const content = node("div");
    content.append(exports(topicBase, descendants));
    if (!evidence.length) {
      content.append(node("p", "Highlight text in a library PDF, then choose Keep as evidence and select a research topic.", "discovery-muted"));
      return content;
    }
    const list = node("ol", "", "project-list");
    for (const item of evidence) {
      const row = node("li"), quote = node("blockquote", item.quote), form = node("form", "", "settings-form");
      const note = node("textarea"), position = node("select");
      options(position, STANCE);
      position.value = item.position;
      note.value = item.note;
      note.maxLength = 4000;
      note.rows = 2;
      row.append(node("h2", `${item.title} · p. ${item.page}`), quote);
      if (item.link) row.append(link("Open original passage", item.link));
      else row.append(node("p", ({ changed: "This passage was saved from a previous PDF.", unverified: "The original PDF edition needs verification." })[item.state] || "The PDF source is unavailable.", "discovery-muted"));
      const status = node("p");
      status.setAttribute("role", "status");
      const save = node("button", "Save evidence", "button ghost");
      form.append(input("Position ", position), input("Note ", note), save, status);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await api(`${projectBase}/topics/${item.topicId}/evidence/${item.id}`, { method: "PATCH", body: { position: position.value, note: note.value } });
          status.textContent = "Evidence saved.";
        } catch (error) { status.textContent = error.message; }
        finally { save.disabled = false; }
      });
      row.append(form);
      list.append(row);
    }
    content.append(list);
    return content;
  }

  function legacyMap({ maps, linked }, base) {
    const disclosure = node("details"), select = node("select"), report = node("p");
    disclosure.append(node("summary", "Linked Research Map"));
    options(select, [["", "No linked map"], ...maps.map(map => [map.id, map.question || "Untitled map"])]);
    select.value = maps.some(map => map.id === linked) ? linked : "";
    const open = link("Open Research Map", "");
    function update(id) {
      open.hidden = !id;
      if (id) open.href = `/research.html?id=${encodeURIComponent(id)}`;
    }
    update(select.value);
    const save = button("Save link", async () => {
      save.disabled = true;
      try {
        const result = await api(`${base}/legacy-map`, { method: "PUT", body: { mapId: select.value } });
        update(result.mapId);
        report.textContent = "Research Map link saved.";
      } catch (error) { report.textContent = error.message; }
      finally { save.disabled = false; }
    });
    const actions = node("div", "", "project-controls");
    actions.append(input("Research Map ", select), save, open);
    report.setAttribute("role", "status");
    disclosure.append(actions, report);
    return disclosure;
  }

  function outlineView({ blocks, evidence, legacy, topicBase, descendants }) {
    const content = node("div"), list = node("ol", "", "project-list");
    const draft = blocks.map(item => ({ ...item }));
    const status = node("p");
    status.setAttribute("role", "status");
    const save = button("Save outline", async () => {
      save.disabled = true;
      try {
        const saved = await api(`${topicBase}/outline`, { method: "PUT", body: { blocks: draft } });
        draft.splice(0, draft.length, ...saved);
        renderBlocks();
        status.textContent = "Outline saved.";
      } catch (error) { status.textContent = error.message; }
      finally { save.disabled = false; }
    }, "button primary");
    function renderBlocks() {
      list.replaceChildren(...draft.map((item, index) => {
        const row = node("li"), toolbar = node("div", "", "project-controls");
        const kind = node("select"), text = node("textarea");
        options(kind, KIND);
        kind.value = item.kind;
        text.value = item.text;
        text.rows = 3;
        text.maxLength = 4000;
        kind.addEventListener("change", () => { item.kind = kind.value; });
        text.addEventListener("input", () => { item.text = text.value; });
        function move(step) {
          const other = index + step;
          [draft[other], draft[index]] = [draft[index], draft[other]];
          renderBlocks();
          list.children[other]?.querySelector("select")?.focus();
        }
        const up = button("Move up", () => move(-1)), down = button("Move down", () => move(1));
        up.disabled = index === 0;
        down.disabled = index === draft.length - 1;
        toolbar.append(input("Type ", kind), up, down, button("Remove item", () => { draft.splice(index, 1); renderBlocks(); }));
        row.append(toolbar, input("Outline item ", text));
        if (evidence.length) {
          const sources = node("details");
          sources.append(node("summary", "Evidence references"));
          for (const source of evidence) {
            const check = node("input");
            check.type = "checkbox";
            check.checked = item.evidenceIds.includes(source.id);
            check.addEventListener("change", () => {
              item.evidenceIds = check.checked ? [...item.evidenceIds, source.id] : item.evidenceIds.filter(id => id !== source.id);
            });
            const label = input(`${source.title}, p. ${source.page}`, check);
            label.className = "project-check";
            sources.append(label);
          }
          row.append(sources);
        }
        return row;
      }));
    }
    const actions = node("div", "", "project-controls");
    actions.append(button("Add outline item", () => {
      draft.push({ kind: "claim", text: "", evidenceIds: [] });
      renderBlocks();
      list.lastElementChild?.querySelector("textarea")?.focus();
    }), save);
    content.append(exports(topicBase, descendants), legacyMap(legacy, topicBase), list, actions, status);
    renderBlocks();
    return content;
  }
  return { evidence: evidenceView, outline: outlineView };
}
