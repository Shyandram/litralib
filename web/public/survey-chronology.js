// Each column is an observed year. Distance does not imply elapsed time or citation links.
export function surveyChronology({ points, state, node, button, link }) {
  const root = node("section", "", "chronology");
  const events = [...points].sort((a, b) => a.year - b.year);
  const tracks = [...new Set(events.map(item => item.track || "Other"))];
  const tools = node("div", "", "chron-tools"), body = node("div");
  const count = node("span", "", "chron-count");
  const controls = node("div", "", "chron-switch");
  const name = point => point.track || "Other";
  const tone = point => String(tracks.indexOf(name(point)) % 6);
  const sourceNames = new Map();
  for (const point of events) for (const source of point.citations) {
    if (!sourceNames.has(source.title)) sourceNames.set(source.title, sourceNames.size + 1);
  }
  const tableView = button("Map", () => switchMode("map"), "");
  const listView = button("List", () => switchMode("list"), "");
  controls.append(tableView, listView);
  const filter = node("select");
  filter.setAttribute("aria-label", "Research direction");
  filter.append(new Option("All directions", ""));
  for (const track of tracks) filter.append(new Option(track, track));
  filter.value = tracks.includes(state.track) ? state.track : "";
  filter.addEventListener("change", () => { state.track = filter.value; render(); });
  const search = node("input");
  search.placeholder = "Search milestones";
  search.type = "search";
  search.setAttribute("aria-label", search.placeholder);
  if (events.length >= 15) search.value = state.term || "";
  search.addEventListener("input", () => { state.term = search.value; render(); });
  tools.append(count);
  if (events.length >= 15) tools.append(search);
  if (tracks.length > 1) tools.append(filter);
  if (events.length > 1) tools.append(controls);
  root.append(tools, body);

  function switchMode(mode) {
    state.mode = mode;
    render();
  }

  function reference(point) {
    const details = node("details", "", "chron-reference");
    const sources = point.citations;
    const first = sources[0];
    const locator = source => source.page ? `p. ${source.page}` : "Abstract";
    const summary = node("summary", `Review ${sourceNames.get(first.title)} · ${locator(first)}${sources.length > 1 ? ` +${sources.length - 1}` : ""}`);
    summary.title = first.title;
    details.append(summary);
    for (const source of sources) {
      const entry = node("div");
      entry.append(node("span", [source.surveyYear, locator(source), source.sourceChanged ? "Original PDF unavailable" : ""].filter(Boolean).join(" · "), "discovery-muted"));
      entry.append(source.url ? link(source.title, source.url, "chron-link") : node("strong", source.title));
      entry.append(node("blockquote", source.quote));
      details.append(entry);
    }
    return details;
  }

  function description(point) {
    const copy = node("div", "", "chron-copy");
    const heading = node("h3", point.title);
    heading.setAttribute("aria-label", `${point.year} · ${point.title}`);
    copy.append(heading);
    if (point.track) copy.append(node("span", point.track, "chron-tag"));
    const sentence = point.description.match(/^.*?(?:[。！？]|[.!?](?=\s|$))/u)?.[0];
    if (sentence && sentence.length >= 12 && point.description.length > sentence.length + 8) {
      const more = node("details", "", "chron-more");
      more.append(node("summary", sentence), node("p", point.description.slice(sentence.length).trim()));
      copy.append(more);
    } else copy.append(node("p", point.description));
    return copy;
  }

  function article(point, showYear) {
    const row = node("div", "", "chron-event");
    row.dataset.tone = tone(point);
    row.append(node("span", showYear ? String(point.year) : "", "chron-year"), description(point));
    const refs = node("div", "", "chron-refs");
    if (/^\d{4}\.\d{4,5}$/.test(point.workArxiv || "")) {
      refs.append(link("Original paper ↗", `https://arxiv.org/abs/${point.workArxiv}`, "chron-link"));
    }
    refs.append(reference(point));
    row.append(refs);
    return row;
  }

  function render() {
    const term = search.value.trim().toLocaleLowerCase();
    const items = events.filter(p => (!filter.value || name(p) === filter.value)
      && (!term || [p.year, p.title, p.track, p.description, ...p.citations.map(s => s.title)].join(" ").toLocaleLowerCase().includes(term)));
    const years = [...new Set(items.map(item => item.year))];
    const map = events.length > 1 && (state.mode || (matchMedia("(max-width: 720px)").matches || years.length > 15 ? "list" : "map")) === "map";
    tableView.setAttribute("aria-pressed", String(map));
    listView.setAttribute("aria-pressed", String(!map));
    count.textContent = [years.length > 1 ? `${years[0]}–${years.at(-1)}` : years[0],
      `${items.length} milestone${items.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
    body.replaceChildren();
    if (!items.length) {
      body.append(node("p", "No matching milestones. Try another term or direction.", "discovery-muted"));
      return;
    }
    if (!map) {
      const list = node("ol", "", "survey-line");
      for (const [index, point] of items.entries()) {
        const row = node("li");
        const start = point.year !== items[index - 1]?.year;
        if (start) row.className = "chron-start";
        row.append(article(point, start));
        list.append(row);
      }
      body.append(list);
      return;
    }
    const scroller = node("div", "", "chron-scroll");
    scroller.tabIndex = 0;
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", "Milestones by research direction and year. Scroll horizontally for more years.");
    const table = node("table"), header = table.createTHead().insertRow();
    const panel = node("div", "", "chron-focus");
    panel.setAttribute("aria-live", "polite");
    const buttons = new Map();
    function select(point) {
      state.selected = point.id;
      for (const [event, control] of buttons) control.setAttribute("aria-pressed", String(event === point));
      panel.replaceChildren(article(point, true));
    }
    for (const column of ["Direction", ...years]) {
      const cell = node("th", String(column));
      cell.scope = "col";
      header.append(cell);
    }
    const rows = table.createTBody();
    for (const track of tracks) {
      const matching = items.filter(p => name(p) === track);
      if (!matching.length) continue;
      const row = rows.insertRow(), label = node("th", track);
      label.scope = "row";
      row.dataset.tone = tone(matching[0]);
      row.append(label);
      for (const year of years) {
        const cell = row.insertCell();
        for (const point of matching.filter(item => item.year === year)) {
          const control = button(point.title, () => select(point), "chron-marker");
          control.title = `${year} · ${point.title}`;
          control.setAttribute("aria-label", control.title);
          buttons.set(point, control);
          cell.append(control);
        }
      }
    }
    scroller.append(table);
    body.append(scroller, node("small", "Only milestone years are shown. Select a study to see its sources.", "discovery-muted"), panel);
    const active = items.find(p => p.id === state.selected) || items[0];
    select(active);
    requestAnimationFrame(() => {
      if (!scroller.isConnected) return;
      const marker = buttons.get(active).getBoundingClientRect(), bounds = scroller.getBoundingClientRect();
      if (marker.right > bounds.right) scroller.scrollLeft = marker.right - bounds.right + 8;
    });
  }
  render();
  return root;
}
