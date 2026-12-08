export function authorReviewPanel({ api, endpoint, node, input, options }) {
  const panel = node("details"), body = node("div");
  panel.append(node("summary", "Review author matches"), body);
  let loaded = false;
  async function load() {
    body.textContent = "Checking the publication’s author sources…";
    try {
      const result = await api(endpoint);
      body.replaceChildren(node("p", result.availability.map(item => `${item.source} · ${item.status}`).join(" / "), "discovery-muted"));
      if (!result.options.length) body.append(node("p", "This record has no author names to match."));
      for (const slot of result.options) {
        const form = node("form", "", "settings-form"), select = node("select"), status = node("p");
        const choices = new Map(slot.choices.map(item => [item.key, item]));
        options(select, [["", "Unlinked"], ...slot.choices.map(item => [item.key, [item.name, item.source, item.orcid || item.openAlexId || item.dblpId].join(" · ")])]);
        const previous = result.reviews.find(item => item.position === slot.position)?.match;
        select.value = previous && choices.has(previous.key) ? previous.key : "";
        const notes = node("p", "", "discovery-muted");
        function showChoice() {
          const item = choices.get(select.value);
          notes.textContent = item ? [item.nameMatch ? "Matches the recorded name" : "Name variation", item.authenticated ? "Publisher authenticated ORCID" : "",
            ...item.institutions].filter(Boolean).join(" · ") : "";
        }
        select.addEventListener("change", showChoice);
        showChoice();
        status.setAttribute("role", "status");
        const submit = node("button", "Save author match", "button ghost");
        form.append(input(`${slot.position}. ${slot.name}`, select), notes, submit, status);
        form.addEventListener("submit", async event => {
          event.preventDefault();
          submit.disabled = true;
          try {
            await api(endpoint, { method: "PUT", body: { position: slot.position, key: select.value } });
            status.textContent = "Author review saved.";
          } catch (error) { status.textContent = error.message; }
          finally { submit.disabled = false; }
        });
        body.append(form);
      }
    } catch (error) {
      loaded = false;
      body.textContent = error.message;
    }
  }
  panel.addEventListener("toggle", () => { if (panel.open && !loaded) { loaded = true; void load(); } });
  return panel;
}
