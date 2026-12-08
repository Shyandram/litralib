// The library Filter button: reading status, year range and "has a PDF", on top of the sidebar view and tags.
// Tags are not duplicated here as a second filter: the panel toggles the same tag filters the sidebar uses.
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

export const EMPTY_LIBRARY_FILTERS = Object.freeze({ status: "", yearFrom: "", yearTo: "", hasPdf: false });
export const STATUS_FILTERS = { "": "Any status", none: "Not started", want: "Want to read", reading: "Reading", done: "Done" };

const year = (value) => {
  const number = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(number) ? number : null;
};

export function normalizeLibraryFilters(filters = {}) {
  return {
    status: Object.hasOwn(STATUS_FILTERS, filters.status) ? filters.status : "",
    yearFrom: year(filters.yearFrom) === null ? "" : String(year(filters.yearFrom)),
    yearTo: year(filters.yearTo) === null ? "" : String(year(filters.yearTo)),
    hasPdf: Boolean(filters.hasPdf),
  };
}

export function matchesLibraryFilters(paper, filters) {
  if (filters.status === "none" && paper.readingStatus) return false;
  if (filters.status && filters.status !== "none" && paper.readingStatus !== filters.status) return false;
  const from = year(filters.yearFrom), to = year(filters.yearTo), published = year(paper.year);
  if ((from !== null || to !== null) && published === null) return false;
  if (from !== null && published < from) return false;
  if (to !== null && published > to) return false;
  if (filters.hasPdf && !paper.pdf) return false;
  return true;
}

export function activeLibraryFilterCount(filters) {
  return Number(Boolean(filters.status)) + Number(Boolean(filters.yearFrom || filters.yearTo)) + Number(Boolean(filters.hasPdf));
}

// tags: [{ kind, value, label, active }]. Calls onChange(filters) for status/year/PDF, onTag(kind, value) for a
// tag, and onClear() for "Clear filters".
export function renderFilterPanel(host, { filters, canUseStatus, tags, onChange, onTag, onClear }) {
  const form = el("form", "library-filter-form");
  form.addEventListener("submit", (event) => event.preventDefault());
  const field = (label, control) => { const wrap = el("label", "library-filter-field"); wrap.append(el("span", "", label), control); return wrap; };
  if (canUseStatus) {
    const status = el("select");
    for (const [value, label] of Object.entries(STATUS_FILTERS)) status.append(new Option(label, value, false, filters.status === value));
    status.addEventListener("change", () => onChange({ ...filters, status: status.value }));
    form.append(field("Reading status", status));
  }
  const years = el("div", "library-filter-years");
  const yearInput = (key, label) => {
    const input = el("input");
    Object.assign(input, { type: "number", inputMode: "numeric", min: "1900", max: "2100", step: "1", placeholder: label, value: filters[key] });
    input.setAttribute("aria-label", `Year ${label.toLocaleLowerCase()}`);
    input.addEventListener("change", () => onChange({ ...filters, [key]: input.value }));
    return input;
  };
  years.append(yearInput("yearFrom", "From"), el("span", "", "to"), yearInput("yearTo", "To"));
  const yearField = el("div", "library-filter-field");
  yearField.append(el("span", "", "Year"), years);
  const pdf = el("input");
  pdf.type = "checkbox";
  pdf.checked = filters.hasPdf;
  pdf.addEventListener("change", () => onChange({ ...filters, hasPdf: pdf.checked }));
  const pdfLabel = el("label", "library-filter-check");
  pdfLabel.append(pdf, document.createTextNode("Has a stored PDF"));
  form.append(yearField, pdfLabel);
  if (tags.length) {
    const group = el("fieldset", "library-filter-tags");
    group.append(el("legend", "", "Tags"));
    const list = el("div", "library-filter-tag-list");
    for (const tag of tags) {
      const chip = el("button", `library-filter-tag${tag.active ? " active" : ""}`, tag.label);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(tag.active));
      chip.addEventListener("click", () => onTag(tag.kind, tag.value));
      list.append(chip);
    }
    group.append(list);
    form.append(group);
  }
  const clear = el("button", "button ghost library-filter-clear", "Clear filters");
  clear.type = "button";
  clear.addEventListener("click", onClear);
  form.append(clear);
  host.replaceChildren(form);
}
