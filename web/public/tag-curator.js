const node = (tag, text, className = "") => {
  const element = document.createElement(tag);
  element.textContent = text ?? "";
  element.className = className;
  return element;
};
const button = (label, action, className = "button ghost") => {
  const element = node("button", label, className);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
};

export function createTagCurator({ root, api, onApplied }) {
  let epoch = 0, review, entries = [], scope, busy = false;
  const status = node("p", "", "muted"); status.setAttribute("role", "status");
  const preview = node("div", "", "tag-review-preview");
  const dictionary = node("details", "", "tag-dictionary");
  dictionary.append(node("summary", "Tag dictionary"));
  const editor = node("form");
  dictionary.append(editor);
  const refresh = button("Review public tags", () => load());
  const undo = button("Undo last review", () => mutate("/api/tags/review/undo", {}));
  undo.hidden = true;
  const controls = node("div", "", "tag-curator-controls"); controls.append(refresh, undo);
  const title = node("h4", "Tag curator");
  root.append(title, node("p", "Keep public tags clear and consistent using saved insights. Reviews use no additional Pi quota.", "muted"), controls, status, preview, dictionary);

  function setBusy(value) {
    busy = value;
    root.querySelectorAll("button, input, textarea, select").forEach(element => { element.disabled = value; });
    if (!value) updateApply();
  }
  function updateApply() {
    const checkboxes = [...preview.querySelectorAll(".tag-review-change input")];
    const selected = checkboxes.filter(input => input.checked).length;
    const all = preview.querySelector(".tag-review-select-all");
    if (all) {
      all.checked = selected > 0 && selected === checkboxes.length;
      all.indeterminate = selected > 0 && selected < checkboxes.length;
      all.disabled = busy || !checkboxes.length;
    }
    const count = preview.querySelector(".tag-review-selection-count");
    if (count) count.textContent = `${selected} of ${checkboxes.length} selected`;
    const clear = preview.querySelector(".tag-review-clear");
    if (clear) clear.disabled = busy || !selected;
    const apply = preview.querySelector(".tag-review-apply");
    if (apply) {
      apply.disabled = busy || !selected;
      apply.textContent = `Apply selected changes (${selected})`;
    }
  }
  async function mutate(url, body) {
    if (busy) return;
    const requestEpoch = epoch;
    setBusy(true);
    try {
      await api(url, { method: "POST", body });
      if (requestEpoch !== epoch) return;
      const selected = review?.changes.filter(change => body.changeIds?.includes(change.id)) ?? [];
      await onApplied(selected);
      if (requestEpoch !== epoch) return;
      if (await load(scope)) status.textContent = url.endsWith("undo") ? "Last review undone." : "Selected public-tag changes applied. You can undo this review.";
    } catch (error) { if (requestEpoch === epoch) status.textContent = error.message; }
    finally { if (requestEpoch === epoch) setBusy(false); }
  }
  function drawReview() {
    preview.replaceChildren();
    undo.hidden = !review.undoAvailable;
    status.textContent = `${review.stats.papers} papers · ${review.stats.untagged} untagged · ${review.stats.savedInsights} saved insights. Three checks complete. ${scope ? "Reviewing this paper only." : "Reviewing the library."}`;
    if (!review.changes.length) preview.append(node("p", "No supported changes found."));
    const changes = node("div", "", "tag-review-changes");
    for (const change of review.changes) {
      const row = node("label", "", "tag-review-change");
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.value = change.id;
      checkbox.dataset.kind = change.kind; checkbox.dataset.confidence = change.confidence;
      checkbox.checked = change.confidence === "high";
      checkbox.addEventListener("change", updateApply);
      const copy = node("span");
      copy.append(node("strong", change.kind === "rename" ? `${change.from} → ${change.to} (${change.count} papers)` : `${change.paperTitle} → ${change.to}`), node("small", `${change.confidence} confidence · ${change.reason}`));
      row.append(checkbox, copy); changes.append(row);
    }
    if (review.changes.length) {
      const selection = node("div", "", "tag-review-selection");
      const heading = node("div", "", "tag-review-selection-heading");
      const allLabel = node("label", "", "tag-review-select-all-label");
      const all = node("input", "", "tag-review-select-all"); all.type = "checkbox";
      allLabel.append(all, node("span", "Select all"));
      const count = node("span", "", "tag-review-selection-count");
      count.setAttribute("role", "status"); count.setAttribute("aria-live", "polite"); count.setAttribute("aria-atomic", "true");
      heading.append(allLabel, count);
      const choose = predicate => {
        for (const input of changes.querySelectorAll("input")) input.checked = predicate(input);
        updateApply();
      };
      all.addEventListener("change", () => { const checked = all.checked; choose(() => checked); });
      const actions = node("div", "", "tag-review-selection-actions");
      const clear = button("Clear selection", () => choose(() => false), "button ghost tag-review-clear");
      const select = node("select", "", "tag-review-select-by");
      select.setAttribute("aria-label", "Select changes by confidence or type");
      for (const [value, label] of [["", "Select by…"], ["confidence:high", "High confidence only"], ["confidence:medium", "Medium confidence only"], ["confidence:low", "Low confidence only"], ["kind:rename", "Name changes only"], ["kind:assign", "Assignments only"], ["invert", "Invert selection"]]) {
        const option = node("option", label); option.value = value;
        if (value.includes(":")) { const [key, match] = value.split(":"); option.disabled = !review.changes.some(change => change[key] === match); }
        select.append(option);
      }
      select.addEventListener("change", () => {
        const value = select.value;
        if (value === "invert") choose(input => !input.checked);
        else if (value) { const [key, match] = value.split(":"); choose(input => input.dataset[key] === match); }
        select.value = "";
      });
      actions.append(clear, select); selection.append(heading, actions);
      preview.append(selection, changes);
      const apply = button("Apply selected changes", () => mutate("/api/tags/review", { token: review.token, paperId: scope, changeIds: [...changes.querySelectorAll("input:checked")].map(input => input.value) }), "button primary tag-review-apply");
      preview.append(apply); updateApply();
    }
    if (review.uncertain.length) {
      const details = node("details"); details.append(node("summary", `${review.uncertain.length} papers need closer review`));
      const list = node("ul");
      for (const paper of review.uncertain) list.append(node("li", `${paper.paperTitle}: ${paper.reason}`));
      details.append(list); preview.append(details);
    }
  }
  function drawDictionary(openIndex = -1) {
    editor.replaceChildren(node("p", "Define the names, meanings and aliases used in reviews. Saving does not rename existing tags.", "muted"));
    const rows = node("div", "", "tag-dictionary-rows");
    entries.forEach((entry, index) => {
      const row = node("details", "", "tag-dictionary-entry");
      row.open = index === openIndex;
      row.append(node("summary", `${entry.name || "New tag"}${entry.abbreviation ? ` · ${entry.abbreviation}` : ""}`));
      const fields = node("div", "", "tag-dictionary-fields");
      for (const [key, label, max] of [["name", "Canonical name", 100], ["abbreviation", "Sidebar abbreviation", 24], ["definition", "Definition", 500], ["aliases", "Aliases (comma separated)", 2000]]) {
        const field = node("label", label), input = node(key === "definition" ? "textarea" : "input");
        input.value = key === "aliases" ? entry.aliases.join(", ") : entry[key];
        input.maxLength = max; input.required = ["name", "definition"].includes(key);
        input.addEventListener("invalid", () => { row.open = true; dictionary.open = true; });
        input.addEventListener("input", () => { entry[key] = key === "aliases" ? input.value.split(",").map(value => value.trim()).filter(Boolean) : input.value; });
        field.append(input); fields.append(field);
      }
      fields.append(button("Remove dictionary entry", () => { entries.splice(index, 1); drawDictionary(); }));
      row.append(fields);
      rows.append(row);
    });
    const add = button("Add dictionary entry", () => { entries.push({ name: "", abbreviation: "", definition: "", aliases: [] }); drawDictionary(entries.length - 1); editor.querySelector(".tag-dictionary-rows")?.lastElementChild?.scrollIntoView({ block: "nearest" }); });
    const save = node("button", "Save dictionary", "button primary"); save.type = "submit";
    editor.append(rows, add, save);
  }
  editor.addEventListener("submit", async event => {
    event.preventDefault();
    const requestEpoch = epoch; setBusy(true);
    try {
      await api("/api/tags/dictionary", { method: "PUT", body: { entries } });
      if (requestEpoch !== epoch) return;
      if (await load(scope)) status.textContent = "Dictionary saved. Review the refreshed proposals before applying changes.";
    } catch (error) { if (requestEpoch === epoch) status.textContent = error.message; }
    finally { if (requestEpoch === epoch) setBusy(false); }
  });
  async function load(paperId) {
    const requestEpoch = ++epoch; scope = paperId;
    preview.replaceChildren(); status.textContent = "Checking names, evidence and assignments…"; setBusy(true);
    try {
      const [vocabulary, result] = await Promise.all([api("/api/tags/dictionary"), api(`/api/tags/review${paperId ? `?paperId=${encodeURIComponent(paperId)}` : ""}`)]);
      if (requestEpoch !== epoch) return;
      entries = vocabulary; review = result; drawReview(); drawDictionary();
      return true;
    } catch (error) { if (requestEpoch === epoch) status.textContent = error.message; }
    finally { if (requestEpoch === epoch) setBusy(false); }
  }
  return { load, reset() { epoch++; review = undefined; entries = []; scope = undefined; preview.replaceChildren(); editor.replaceChildren(); status.textContent = ""; undo.hidden = true; setBusy(false); } };
}
