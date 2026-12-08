// Finder-style tag menu for one or more papers: the colour circles of your coloured tags, up to eight tags with
// ✓ (all papers) / – (some), and a "Tags…" field that finds a tag or makes a new private one.
// ctx: { current() → { papers, tags, sharedTags, preferences, identity }, apply(tag, papers), remove(tag, papers),
//        createPrivate(name, papers), suggest(name, papers), newTag(papers) } — each action resolves to { changed, skipped }
//        (or nothing), after which the menu redraws from ctx.current(). newTag closes the menu and opens the New tag dialog.
import { canApply, colorTargets, matchTags, menuState, resolveTyped, TAG_COLOR_NAMES } from "./tag-model.js?v=3";
import { tagDot } from "./tag-sidebar.js?v=4";

const SHOWN = 8;
const MARK = { all: "✓", some: "–", none: "" };
const STATE_WORD = { all: "on all", some: "on some", none: "not on" };
let current = null;

const node = (tag, className = "", text = "") => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

export function closeTagMenu({ restoreFocus = true } = {}) {
  if (!current) return;
  const { menu, anchor, cleanup } = current;
  current = null;
  cleanup();
  menu.remove();
  if (restoreFocus && anchor?.isConnected) anchor.focus();
}

export const tagMenuOpen = () => Boolean(current);

export function openTagMenu({ papers: initialPapers, anchor, point, ctx }) {
  closeTagMenu({ restoreFocus: false });
  const ids = new Set(initialPapers.map((paper) => paper.id));
  const menu = node("div", "tag-menu");
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-label", initialPapers.length === 1 ? `Tags for ${initialPapers[0].title}` : `Tags for ${initialPapers.length} papers`);
  const status = node("p", "tag-menu-status");
  status.setAttribute("role", "status");
  const input = node("input", "tag-menu-input");
  input.type = "text";
  input.placeholder = "Tags…";
  input.setAttribute("aria-label", "Find or create a tag");
  input.autocomplete = "off";
  const circles = node("div", "tag-color-row");
  circles.setAttribute("role", "group");
  circles.setAttribute("aria-label", "Colours");
  const list = node("div", "tag-menu-list");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Tags");
  const choices = node("div", "tag-menu-choices");
  menu.append(circles, list, input, choices, status);
  if (ctx.newTag) {
    const more = node("button", "tag-menu-item tag-menu-new", "New tag…");
    more.type = "button";
    more.addEventListener("click", () => { const { papers } = snapshot(); closeTagMenu({ restoreFocus: false }); ctx.newTag(papers); });
    menu.insertBefore(more, status);
  }
  let busy = false;

  const snapshot = () => {
    const now = ctx.current();
    return { ...now, papers: now.papers.filter((paper) => ids.has(paper.id)) };
  };
  const usable = (tag, papers, identity) => papers.some((paper) => canApply(tag, paper, identity));
  const report = (result, verb, why = (count) => `you can't change ${count === 1 ? "it" : "them"}`) => {
    if (!result) return;
    const parts = [];
    if (result.changed) parts.push(`${verb} ${result.changed} paper${result.changed === 1 ? "" : "s"}`);
    if (result.skipped) parts.push(`${result.skipped} skipped (${why(result.skipped)})`);
    status.textContent = parts.join(" · ");
  };
  const act = async (work) => {
    if (busy) return;
    busy = true;
    menu.classList.add("busy");
    menu.setAttribute("aria-busy", "true");
    try { await work(); } catch (error) { status.textContent = error.message; }
    finally { busy = false; menu.classList.remove("busy"); menu.removeAttribute("aria-busy"); if (current?.menu === menu) draw(); }
  };
  const toggle = (tag) => act(async () => {
    const { papers, sharedTags } = snapshot();
    const state = menuState(tag, papers, sharedTags);
    if (state === "all") report(await ctx.remove(tag, papers), "Removed from");
    else report(await ctx.apply(tag, papers), "Tagged");
  });

  function draw() {
    // Redrawing replaces the buttons; keep keyboard focus on the same tag or colour.
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const keep = focused?.dataset?.tagKey ? `.tag-menu-item[data-tag-key="${CSS.escape(focused.dataset.tagKey)}"]` : focused?.dataset?.color ? `.tag-color-choice[data-color="${CSS.escape(focused.dataset.color)}"]` : "";
    const { papers, tags, sharedTags, preferences, identity } = snapshot();
    if (!papers.length) { closeTagMenu(); return; }
    const targets = colorTargets(tags, preferences);
    circles.replaceChildren(...Object.keys(TAG_COLOR_NAMES).filter((color) => targets[color] && usable(targets[color], papers, identity)).map((color) => {
      const tag = targets[color];
      const state = menuState(tag, papers, sharedTags);
      const circle = node("button", `tag-color-choice${state === "all" ? " selected" : state === "some" ? " partial" : ""}`);
      circle.type = "button";
      circle.dataset.color = color;
      circle.setAttribute("aria-pressed", state === "all" ? "true" : state === "some" ? "mixed" : "false");
      circle.setAttribute("aria-label", `${TAG_COLOR_NAMES[color]}: ${tag.name}, ${STATE_WORD[state]} the selected papers`);
      circle.title = tag.name;
      circle.append(tagDot(color));
      circle.addEventListener("click", () => toggle(tag));
      return circle;
    }));
    circles.hidden = !circles.children.length;
    const query = input.value.trim();
    const candidates = tags.filter((tag) => usable(tag, papers, identity));
    const ranked = query
      ? matchTags(query, candidates)
      : [...candidates].sort((a, b) => {
        const order = { all: 0, some: 1, none: 2 };
        return order[menuState(a, papers, sharedTags)] - order[menuState(b, papers, sharedTags)] || (a.color ? 0 : 1) - (b.color ? 0 : 1) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      });
    list.replaceChildren(...ranked.slice(0, SHOWN).map((tag) => {
      const state = menuState(tag, papers, sharedTags);
      const item = node("button", "tag-menu-item");
      item.type = "button";
      item.dataset.tagKey = tag.key;
      item.setAttribute("aria-pressed", state === "all" ? "true" : state === "some" ? "mixed" : "false");
      const mark = node("span", "tag-menu-mark", MARK[state]);
      mark.setAttribute("aria-hidden", "true");
      item.append(mark, tagDot(tag.color), node("span", "tag-menu-name", tag.name));
      if (tag.kind === "private") item.append(node("span", "tag-kind tag-kind-private", "🔒"));
      if (tag.kind === "shared") item.append(node("span", "tag-kind tag-kind-shared", "👥"));
      for (const icon of item.querySelectorAll(".tag-kind")) icon.setAttribute("aria-hidden", "true");
      item.setAttribute("aria-label", `${tag.name} (${tag.kind}), ${STATE_WORD[state]} the selected papers`);
      item.addEventListener("click", () => toggle(tag));
      return item;
    }));
    if (!list.children.length) list.append(node("p", "tag-menu-empty", query ? "Press Enter to make this tag" : "No tags yet. Type a name."));
    if (keep && !menu.contains(document.activeElement)) (menu.querySelector(keep) ?? input).focus();
  }

  const submit = () => act(async () => {
    const name = input.value.trim();
    if (!name) return;
    const { papers, tags, identity } = snapshot();
    const resolved = resolveTyped(name, tags, papers, identity);
    choices.replaceChildren();
    if (resolved.action === "use") {
      const state = menuState(resolved.tag, papers, snapshot().sharedTags);
      report(state === "all" ? await ctx.remove(resolved.tag, papers) : await ctx.apply(resolved.tag, papers), state === "all" ? "Removed from" : "Tagged");
      input.value = "";
    } else if (resolved.action === "create-private") {
      report(await ctx.createPrivate(resolved.name, papers), "Tagged");
      input.value = "";
    } else {
      choices.replaceChildren(...resolved.choices.map((choice) => {
        const option = node("button", "button ghost tag-menu-choice", choice.label);
        option.type = "button";
        option.addEventListener("click", () => act(async () => {
          const fresh = snapshot().papers;
          if (choice.action === "suggest") report(await ctx.suggest(choice.name, fresh), `Suggested ${choice.name} for`, () => "already tagged or suggested");
          else report(await ctx.createPrivate(choice.name, fresh), "Tagged");
          choices.replaceChildren();
          input.value = "";
        }));
        return option;
      }));
      choices.querySelector("button")?.focus();
    }
  });

  input.addEventListener("input", () => { choices.replaceChildren(); draw(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); submit(); }
    if (event.key === "ArrowDown") { event.preventDefault(); list.querySelector("button")?.focus(); }
  });
  const onKey = (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeTagMenu(); return; }
    if (!["ArrowDown", "ArrowUp"].includes(event.key) || event.target === input) return;
    const items = [...menu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && at === 0) { input.focus(); return; }
    items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const onPointer = (event) => { if (!menu.contains(event.target)) closeTagMenu({ restoreFocus: false }); };
  document.addEventListener("keydown", onKey, true);
  // From the next tick, and only while this menu is still open (a menu closed in the same tick leaves no listener).
  setTimeout(() => { if (current?.menu === menu) document.addEventListener("pointerdown", onPointer, true); }, 0);
  current = { menu, anchor, cleanup: () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true); } };

  draw();
  document.body.append(menu);
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const box = anchor?.getBoundingClientRect?.() ?? { left: 8, bottom: 8, top: 8 };
  const x = point?.x ?? box.left, y = point?.y ?? box.bottom + 4;
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, y + height + 8 > innerHeight ? Math.max(8, (point?.y ?? box.top) - height - 4) : y)}px`;
  (menu.querySelector(".tag-color-choice, .tag-menu-item") ?? input).focus();
  return menu;
}
