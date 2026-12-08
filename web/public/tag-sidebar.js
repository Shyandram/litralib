// Finder-style tags in the sidebar: one "Tags" list. Coloured tags of your own sit on top in the order you drag them
// into; the rest follow by name. Other people's shared tags (Admin only) wait under "All tags (N)…".
// Also the tag context menu (colour circles, then only the actions this person may use) and the New tag dialog.
import { sidebarTags, matchTags, newTagOutcome, TAG_COLOR_NAMES } from "./tag-model.js?v=3";

let showAll = false;

const node = (tag, className = "", text = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

export function tagDot(color) {
  const dot = node("span", "tag-dot");
  dot.dataset.color = color ?? "none";
  dot.setAttribute("aria-hidden", "true");
  return dot;
}

const KIND_LABEL = { public: "Public tag", private: "Private tag", shared: "Shared tag" };

function tagRow(tag, { isActive, onFilter, onContext, abbreviation, paperDrop }) {
  const item = node("button", `nav-item tag-row${isActive(tag) ? " active" : ""}`);
  item.type = "button";
  item.dataset.tagKey = tag.key;
  const shown = tag.kind === "public" ? abbreviation?.(tag) || tag.name : tag.name;
  const label = node("span", "tag-label", shown);
  item.append(tagDot(tag.color), label);
  if (tag.kind === "private") item.append(node("span", "tag-kind tag-kind-private", "🔒"));
  if (tag.kind === "shared") item.append(node("span", "tag-kind tag-kind-shared", "👥"));
  if (!tag.mine && tag.ownerName) label.append(node("small", "tag-owner", ` · ${tag.ownerName}`));
  for (const icon of item.querySelectorAll(".tag-kind")) icon.setAttribute("aria-hidden", "true");
  item.append(node("b", "", String(tag.count ?? 0)));
  const colour = tag.color ? `, ${TAG_COLOR_NAMES[tag.color]}` : "";
  item.setAttribute("aria-label", `${KIND_LABEL[tag.kind]} ${tag.name}${shown !== tag.name ? `, shown as ${shown}` : ""}${!tag.mine && tag.ownerName ? `, owned by ${tag.ownerName}` : ""}${colour}, ${tag.count ?? 0} papers`);
  item.title = shown !== tag.name ? `${tag.name} · shown as ${shown}` : tag.name;
  item.addEventListener("click", () => onFilter(tag));
  item.addEventListener("contextmenu", (event) => { event.preventDefault(); onContext(tag, item, event); });
  item.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) { event.preventDefault(); onContext(tag, item, event); }
  });
  // Touch has no right-click: a 500 ms press opens the same menu, and the click the lifted finger makes is swallowed.
  let press = null;
  const cancel = () => { if (press) { clearTimeout(press.timer); press = null; } };
  item.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    cancel();
    press = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      press = null;
      if (onContext(tag, item, { clientX: event.clientX, clientY: event.clientY }) === false) return;
      const swallow = (click) => { click.preventDefault(); click.stopImmediatePropagation(); };
      item.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => item.removeEventListener("click", swallow, true), 800);
    }, 500) };
  });
  item.addEventListener("pointermove", (event) => { if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel(); });
  for (const type of ["pointerup", "pointercancel"]) item.addEventListener(type, cancel);
  // Papers dragged from the library: only tags the person may put on at least one of them light up and accept the drop.
  if (paperDrop) {
    const carriesPapers = (event) => [...event.dataTransfer.types].includes("text/x-paper-ids");
    item.addEventListener("dragover", (event) => {
      if (!carriesPapers(event) || !paperDrop.accepts(tag)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      item.classList.add("drop-target");
    });
    item.addEventListener("dragleave", () => item.classList.remove("drop-target"));
    item.addEventListener("drop", (event) => {
      item.classList.remove("drop-target");
      if (!carriesPapers(event) || !paperDrop.accepts(tag)) return;
      event.preventDefault();
      let ids = [];
      try { ids = JSON.parse(event.dataTransfer.getData("text/x-paper-ids")); } catch {}
      if (Array.isArray(ids) && ids.length) paperDrop.drop(tag, ids);
    });
  }
  return item;
}

// host: the #tag-nav element. Re-renders fully; cheap for a few hundred tags.
export function renderTagSidebar(host, { tags, preferences, isActive = () => false, onFilter = () => {}, onContext = () => {}, onReorder = () => {}, abbreviation, paperDrop }) {
  const { pinned, rest } = sidebarTags(tags, preferences);
  const options = { isActive, onFilter, onContext, abbreviation, paperDrop };
  const shown = rest.filter((tag) => tag.mine);
  const behind = rest.filter((tag) => !tag.mine);
  const children = [];
  if (pinned.length) {
    const group = node("div", "tag-pinned");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Coloured tags, in your order");
    for (const tag of pinned) {
      const item = tagRow(tag, options);
      item.draggable = true;
      item.addEventListener("dragstart", (event) => { event.dataTransfer.setData("text/x-tag-key", tag.key); event.dataTransfer.effectAllowed = "move"; item.classList.add("dragging"); });
      item.addEventListener("dragend", () => item.classList.remove("dragging"));
      item.addEventListener("dragover", (event) => { if ([...event.dataTransfer.types].includes("text/x-tag-key")) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } });
      item.addEventListener("drop", (event) => {
        const moved = event.dataTransfer.getData("text/x-tag-key");
        if (!moved || moved === tag.key) return;
        event.preventDefault();
        const box = item.getBoundingClientRect();
        const after = event.clientY > box.top + box.height / 2;
        const keys = pinned.map((entry) => entry.key).filter((key) => key !== moved);
        keys.splice(keys.indexOf(tag.key) + (after ? 1 : 0), 0, moved);
        const byKey = new Map([...group.children].map((child) => [child.dataset.tagKey, child]));
        group.replaceChildren(...keys.map((key) => byKey.get(key)));
        onReorder(keys);
      });
      group.append(item);
    }
    children.push(group);
  }
  for (const tag of shown) children.push(tagRow(tag, options));
  if (behind.length) {
    const toggle = node("button", "nav-item tag-all-toggle", `All tags (${pinned.length + rest.length})…`);
    toggle.type = "button";
    toggle.id = "tags-all-toggle";
    toggle.setAttribute("aria-expanded", String(showAll));
    const list = node("div", "tag-all-list");
    list.hidden = !showAll;
    list.append(...behind.map((tag) => tagRow(tag, options)));
    toggle.addEventListener("click", () => { showAll = !showAll; list.hidden = !showAll; toggle.setAttribute("aria-expanded", String(showAll)); });
    children.push(toggle, list);
  }
  if (!children.length) children.push(node("p", "sidebar-nav-empty", "No tags yet"));
  host.replaceChildren(...children);
}

let openMenu = null;
export function closeTagContextMenu() {
  if (!openMenu) return;
  const { menu, anchor, cleanup } = openMenu;
  openMenu = null;
  cleanup();
  menu.remove();
  if (anchor?.isConnected) anchor.focus();
}

// ctx: { color: string|null, onColor?(color|null), onRename?(), onDelete?(), onMembers?() } — absent callbacks are not shown.
// Returns false when there is nothing this person may do with the tag (no menu opens).
export function openTagContextMenu(tag, anchor, ctx = {}) {
  closeTagContextMenu();
  const actions = [["Rename…", ctx.onRename], ["Members…", ctx.onMembers], ["Delete…", ctx.onDelete]].filter(([, run]) => run);
  if (!ctx.onColor && !actions.length) return false;
  const menu = node("div", "tag-context-menu");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `Tag ${tag.name}`);
  const run = (callback, value) => () => { closeTagContextMenu(); callback(value); };
  if (ctx.onColor) {
    const colours = node("div", "tag-color-row");
    colours.setAttribute("role", "group");
    colours.setAttribute("aria-label", "Colour");
    for (const [color, name] of Object.entries(TAG_COLOR_NAMES)) {
      const choice = node("button", `tag-color-choice${ctx.color === color ? " selected" : ""}`);
      choice.type = "button";
      choice.dataset.color = color;
      choice.setAttribute("role", "menuitemradio");
      choice.setAttribute("aria-checked", String(ctx.color === color));
      choice.setAttribute("aria-label", name);
      choice.title = name;
      choice.append(tagDot(color));
      choice.addEventListener("click", run(ctx.onColor, ctx.color === color ? null : color));
      colours.append(choice);
    }
    if (ctx.color) {
      const none = node("button", "tag-color-choice tag-color-none", "×");
      none.type = "button";
      none.setAttribute("role", "menuitem");
      none.setAttribute("aria-label", "No colour");
      none.title = "No colour";
      none.addEventListener("click", run(ctx.onColor, null));
      colours.append(none);
    }
    menu.append(colours);
  }
  for (const [label, callback] of actions) {
    const item = node("button", "tag-context-item", label);
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.addEventListener("click", run(callback));
    menu.append(item);
  }
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  const width = menu.offsetWidth, height = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(box.left + 12, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, box.bottom + height + 8 > innerHeight ? box.top - height - 4 : box.bottom + 4)}px`;
  const items = () => [...menu.querySelectorAll("button")];
  const onKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeTagContextMenu(); return; }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const list = items(), at = list.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    list[(at + step + list.length) % list.length]?.focus();
  };
  const onPointer = (event) => { if (!menu.contains(event.target)) closeTagContextMenu(); };
  document.addEventListener("keydown", onKey, true);
  // Listen for outside presses from the next tick (the press that opened it is not "outside"), and only if this
  // menu is still the open one: a menu closed in the same tick must not leave a listener that closes later menus.
  setTimeout(() => { if (openMenu?.menu === menu) document.addEventListener("pointerdown", onPointer, true); }, 0);
  openMenu = { menu, anchor, cleanup: () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true); } };
  items()[0]?.focus();
  return true;
}

// New tag… : name, kind, colour. Public appears only with papers to tag and for someone who may add public tags.
// Resolves to { action: 'create', kind, name, color } | { action: 'use', tag } | null.
export function openNewTagDialog({ dialog, tags = [], papers = [], canPublic = false, canSuggest = false, canShare = true }) {
  const form = dialog.querySelector("form");
  form.reset();
  const name = form.elements.namedItem("name");
  const existing = dialog.querySelector(".new-tag-existing");
  const error = dialog.querySelector(".form-error");
  error.textContent = "";
  // Editors add public tags; Users may only suggest one for these papers (an editor reviews it).
  const suggestPublic = !canPublic && canSuggest;
  const publicKind = dialog.querySelector('[data-kind="public"]');
  publicKind.hidden = !((canPublic || suggestPublic) && papers.length);
  publicKind.querySelector(".new-tag-public-text").textContent = suggestPublic ? "Suggest for everyone" : "Everyone";
  publicKind.querySelector("small").textContent = suggestPublic ? "public after an editor approves it" : "public, for the selected papers";
  const colors = dialog.querySelector(".new-tag-colors");
  const onKind = () => { colors.hidden = suggestPublic && form.elements.namedItem("kind").value === "public"; };
  colors.hidden = false;
  dialog.querySelector('[data-kind="shared"]').hidden = !canShare;
  dialog.querySelector(".new-tag-papers").textContent = papers.length ? `For ${papers.length} selected paper${papers.length === 1 ? "" : "s"}` : "";
  const showExisting = () => {
    const query = name.value.trim().toLocaleLowerCase();
    const same = query ? matchTags(name.value, tags).filter((tag) => tag.name.toLocaleLowerCase() === query) : [];
    existing.replaceChildren(...same.map((tag) => {
      const use = node("button", "button ghost new-tag-use");
      use.type = "button";
      use.append(tagDot(tag.color), node("span", "", tag.name), node("small", "", ` · ${KIND_LABEL[tag.kind].toLowerCase()}, use it`));
      use.addEventListener("click", () => finish({ action: "use", tag }));
      return use;
    }));
    existing.hidden = !same.length;
  };
  let finish;
  const result = new Promise((resolve) => {
    finish = (value) => { cleanup(); if (dialog.open) dialog.close(); resolve(value); };
  });
  const onInput = () => showExisting();
  const onSubmit = (event) => {
    event.preventDefault();
    const value = name.value.trim();
    if (!value) { error.textContent = "Enter a tag name."; name.focus(); return; }
    const kind = form.elements.namedItem("kind").value || "private";
    finish(newTagOutcome({ kind, name: value, color: form.elements.namedItem("color").value || null }, tags, { suggestPublic }));
  };
  const onClose = () => finish(null);
  const onCancel = (event) => { if (event.target.closest("[data-cancel]")) finish(null); };
  const cleanup = () => { name.removeEventListener("input", onInput); form.removeEventListener("submit", onSubmit); dialog.removeEventListener("close", onClose); form.removeEventListener("click", onCancel); form.removeEventListener("change", onKind); };
  form.addEventListener("change", onKind);
  name.addEventListener("input", onInput);
  form.addEventListener("submit", onSubmit);
  dialog.addEventListener("close", onClose);
  form.addEventListener("click", onCancel);
  existing.hidden = true;
  existing.replaceChildren();
  dialog.showModal();
  name.focus();
  return result;
}
