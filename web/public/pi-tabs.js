// The tabs of the paper details' Pi block: Summary, Ask and Slides, one shown at a time.
// tabs: [{ id, label, body }]; returns { element, select, selected }.
export function piTabs({ tabs, initial, label, prefix, onSelect = () => {} }) {
  const element = document.createElement("div");
  element.className = "pi-tabs";
  const list = document.createElement("div");
  list.className = "pi-tab-list";
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", label);
  element.append(list);
  let selected = "";
  const buttons = tabs.map(({ id, label: name, body }) => {
    const tab = document.createElement("button");
    tab.type = "button"; tab.className = "pi-tab"; tab.textContent = name;
    tab.id = `${prefix}-tab-${id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `${prefix}-panel-${id}`);
    tab.addEventListener("click", () => select(id));
    body.id = `${prefix}-panel-${id}`;
    body.setAttribute("role", "tabpanel");
    body.setAttribute("aria-labelledby", tab.id);
    list.append(tab); element.append(body);
    return tab;
  });
  function select(id) {
    const index = Math.max(0, tabs.findIndex((tab) => tab.id === id));
    selected = tabs[index].id;
    tabs.forEach(({ body }, i) => {
      body.hidden = i !== index;
      buttons[i].setAttribute("aria-selected", String(i === index));
      buttons[i].tabIndex = i === index ? 0 : -1;
    });
    onSelect(selected);
  }
  list.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = buttons.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : step && at >= 0 ? (at + step + tabs.length) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    select(tabs[next].id);
    buttons[next].focus();
  });
  select(initial);
  return { element, select, selected: () => selected };
}
