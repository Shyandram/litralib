import { depart } from "./workspace-motion.js?v=4-shadow";
// One small slide-out menu for the actions that are not a screen's main action ("fewest visible buttons").
// The rule is built in: at most 5 visible items, one level. With no visible item there is no trigger; with exactly
// one, that item is shown as an ordinary button instead of a menu. Items gated by role or loaded later (hidden: true)
// count only once they are visible; call update() after changing them.
// items: [{ label, name?, title?, run?(event), href?, target?, hidden? }] (name: the accessible name, when it says more)  ->  { root, trigger, update, close, items }
export const SLIDE_MENU_MAX = 5;

const node = (tag, className = "", text = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

export function slideMenu({ label = "⋯", title = "More actions", className = "", buttonClass = "button ghost", items = [] } = {}) {
  const root = node("span", `slide-menu ${className}`.trim());
  const trigger = node("button", `${buttonClass} slide-menu-trigger`, label);
  trigger.type = "button";
  trigger.title = title;
  trigger.setAttribute("aria-label", label === "⋯" ? title : label);
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  const list = node("div", "slide-menu-list");
  list.setAttribute("role", "menu");
  list.hidden = true;
  const id = `slide-menu-${Math.random().toString(36).slice(2, 10)}`;
  list.id = id;
  trigger.setAttribute("aria-controls", id);
  let open = false;

  const entry = (item, role) => {
    const control = item.href ? node("a", role ? "slide-menu-item" : buttonClass, item.label) : node("button", role ? "slide-menu-item" : buttonClass, item.label);
    if (item.href) {
      control.href = item.href;
      if (item.target) { control.target = item.target; control.rel = "noopener noreferrer"; }
    } else control.type = "button";
    if (item.title) control.title = item.title;
    if (item.name) control.setAttribute("aria-label", item.name);
    if (role) { control.setAttribute("role", "menuitem"); control.tabIndex = -1; }
    control.addEventListener("click", (event) => {
      // The action may open a panel and move focus there; the menu closes first without taking focus back.
      if (role) close(false);
      if (item.run) { if (!item.href) event.preventDefault(); item.run(event); }
    });
    return control;
  };
  const focusables = () => [...list.querySelectorAll(".slide-menu-item")];
  function place() {
    list.classList.remove("slide-menu-end");
    const box = list.getBoundingClientRect();
    if (box.right > document.documentElement.clientWidth - 8) list.classList.add("slide-menu-end");
  }
  function show() {
    if (open) return;
    open = true;
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    place();
    requestAnimationFrame(() => { if (open) list.classList.add("slide-menu-open"); });
    focusables()[0]?.focus();
    document.addEventListener("pointerdown", outside, true);
  }
  function close(restore = true) {
    if (!open) return;
    open = false;
    // The list lifts away the way it came.
    void depart(list, "drop", { duration: 120 });
    list.classList.remove("slide-menu-open");
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (restore) trigger.focus();
  }
  function outside(event) { if (!root.contains(event.target)) close(false); }
  trigger.addEventListener("click", () => (open ? close() : show()));
  root.addEventListener("keydown", (event) => {
    if (!open) return;
    const all = focusables(), at = all.indexOf(document.activeElement);
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); all[(at + 1) % all.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); all[(at - 1 + all.length) % all.length]?.focus(); }
    else if (event.key === "Home") { event.preventDefault(); all[0]?.focus(); }
    else if (event.key === "End") { event.preventDefault(); all.at(-1)?.focus(); }
    else if (event.key === "Tab") close(false);
  });

  let shown = null;
  function update() {
    const visible = items.filter((item) => item && !item.hidden);
    if (visible.length > SLIDE_MENU_MAX) throw new Error(`A slide-out menu holds at most ${SLIDE_MENU_MAX} items (${visible.length}: ${visible.map((item) => item.label).join(", ")}).`);
    // Pages re-render often; an unchanged menu stays as it is (and stays open). Actions are read when clicked.
    const signature = JSON.stringify(visible.map((item) => [item.label, item.name, item.title, item.href]));
    if (signature === shown) return;
    shown = signature;
    close(false);
    root.hidden = !visible.length;
    if (visible.length === 1) { root.replaceChildren(entry(visible[0], false)); return; }
    list.replaceChildren(...visible.map((item) => entry(item, true)));
    root.replaceChildren(trigger, list);
  }
  update();
  return { root, trigger, update, close, items };
}
