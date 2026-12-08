// LitraLib's motion, shared by every page: things arrive from where they live and leave the way they came.
// - Side panels slide in from their edge and slide back out to it.
// - Middle views (About this paper, the reader, the graph) arrive moving left and leave moving right.
// - Menus, popovers and dialogs fade in with a slight lift or grow.
// Leaving never delays the app: the element hides at once, and a still copy of it (a "ghost": inert, hidden from
// assistive technology, without ids) plays the exit and is removed. With reduced motion nothing moves.
export const MOTION = Object.freeze({ enter: 220, exit: 180, ease: 'cubic-bezier(.2,.8,.2,1)', easeOut: 'cubic-bezier(.4,0,1,1)' });
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const running = new WeakMap();

// Where each kind of thing comes from: the keyframe it starts at (enter) or ends at (exit). These are the separate
// translate and scale properties, so an element's own transform (a centred dialog, a placed popover) is kept.
const FROM = {
  right: { translate: '100% 0' }, left: { translate: '-100% 0' }, bottom: { translate: '0 100%' },
  forward: { translate: 'min(14vw, 120px) 0' }, back: { translate: 'min(-6vw, -48px) 0' },
  lift: { translate: '0 6px' }, drop: { translate: '0 -6px' }, grow: { scale: '.97' }, none: { translate: 'none' },
};
const REST = { translate: 'none', scale: 'none' };
const keyframe = (key) => FROM[key] ?? { transform: key };
const settle = (key) => Object.fromEntries(Object.keys(keyframe(key)).map((name) => [name, REST[name] ?? 'none']));

// Plays `element`'s arrival from `from` (a key of FROM). Returns the Animation, or null when nothing plays.
export function arrive(element, from = 'forward', { duration = MOTION.enter, fade = true } = {}) {
  if (!element || element.hidden || reduced() || typeof element.animate !== 'function') return null;
  running.get(element)?.cancel();
  const animation = element.animate([{ ...keyframe(from), opacity: fade ? 0 : 1 }, { ...settle(from), opacity: 1 }], { duration, easing: MOTION.ease });
  running.set(element, animation);
  animation.addEventListener('finish', () => { if (running.get(element) === animation) running.delete(element); });
  return animation;
}

// The page's styles, for copies drawn inside a closed shadow root (rebuilt when the page's stylesheets change).
let sheets = null, sheetKey = '';
function pageSheets() {
  const list = [...document.styleSheets], key = list.map((sheet) => sheet.href || sheet.ownerNode?.textContent?.length || 0).join('|');
  if (sheets && key === sheetKey) return sheets;
  sheets = [];
  for (const sheet of list) {
    try {
      const copy = new CSSStyleSheet({ media: sheet.media.mediaText || undefined });
      copy.replaceSync([...sheet.cssRules].map((rule) => rule.cssText).filter((text) => !text.startsWith('@import')).join('\n'));
      sheets.push(copy);
    } catch {}
  }
  sheetKey = key;
  return sheets;
}

// A copy of `element` where it was, for its exit. It lives in a closed shadow root, so the page (its selectors, ids,
// form groups, assistive technology, automation) never finds it; the frame is inert and hidden from assistive
// technology. Its ancestors are repeated around it as boxless stand-ins, so styles that depend on where it sat
// (an open sheet, a theme, a dialog's variables) still apply.
function ghostFrame(element, copy, rect, top, bottom, layer) {
  const frame = document.createElement('div');
  frame.className = 'motion-ghost';
  frame.setAttribute('aria-hidden', 'true');
  frame.inert = true;
  Object.assign(frame.style, { position: 'fixed', left: `${rect.left}px`, top: `${top}px`, width: `${rect.width}px`, height: `${bottom - top}px`, overflow: 'hidden', pointerEvents: 'none', zIndex: layer, margin: '0', padding: '0', border: '0', background: 'none' });
  const root = frame.attachShadow({ mode: 'closed' });
  try { root.adoptedStyleSheets = pageSheets(); } catch {}
  let holder = root;
  const chain = [];
  for (let node = element.parentElement; node; node = node.parentElement) chain.unshift(node);
  for (const ancestor of chain) {
    const shell = document.createElement(ancestor.localName);
    for (const { name, value } of ancestor.attributes) if (name !== 'style' && name !== 'hidden') shell.setAttribute(name, value);
    shell.style.display = 'contents';
    holder.append(shell);
    holder = shell;
  }
  holder.append(copy);
  return frame;
}

// Takes a still copy of `element` where it is now, to play its exit after it has been hidden: returns
// { play(to, options) } (a promise that settles when the copy is gone), or null when nothing would show.
export function departure(element, { layer = '' } = {}) {
  if (!element || element.hidden || !element.isConnected || reduced() || typeof element.animate !== 'function') return null;
  const rect = element.getBoundingClientRect();
  const top = Math.max(rect.top, 0), bottom = Math.min(rect.bottom, innerHeight);
  if (rect.width < 1 || bottom - top < 1) return null;
  const style = getComputedStyle(element);
  const zIndex = layer || (style.position === 'fixed' ? '60' : '20');
  const copy = element.cloneNode(true);
  // Canvases (PDF pages, the graph) copy blank; draw their current picture into the copy.
  const canvases = element.querySelectorAll('canvas'), copies = copy.querySelectorAll('canvas');
  canvases.forEach((canvas, index) => { try { copies[index]?.getContext('2d')?.drawImage(canvas, 0, 0); } catch {} });
  Object.assign(copy.style, { position: 'absolute', inset: 'auto', left: '0', top: `${rect.top - top}px`, width: `${rect.width}px`, height: `${rect.height}px`, maxWidth: 'none', maxHeight: 'none', margin: '0', boxSizing: 'border-box', display: style.display === 'none' ? 'block' : style.display, transform: 'none', translate: 'none', scale: 'none', animation: 'none', transition: 'none' });
  copy.hidden = false;
  // The stand-in ancestors are read now, while the element still sits in them.
  const frame = ghostFrame(element, copy, rect, top, bottom, zIndex);
  return {
    play(to = 'right', { duration = MOTION.exit, fade = true } = {}) {
      running.get(element)?.cancel();
      document.body.append(frame);
      const animation = frame.animate([{ ...settle(to), opacity: 1 }, { ...keyframe(to), opacity: fade ? 0 : 1 }], { duration, easing: MOTION.easeOut, fill: 'forwards' });
      return animation.finished.catch(() => {}).then(() => frame.remove());
    },
  };
}

// Plays `element` leaving towards `to` with a copy, so the caller can hide or empty the element right away.
// Call it before hiding. Returns a promise that settles when the copy is gone.
export function depart(element, to = 'right', options = {}) {
  return departure(element)?.play(to, options) ?? Promise.resolve();
}

// Shown on screen: laid out and not hidden by visibility.
const shown = (element) => Boolean(element?.isConnected && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');

// Runs `change` (which shows or hides `element`, by any means: hidden, a class, a media query) and moves the
// element accordingly: it slides in from `edge` when it appears and back out to `edge` when it disappears.
export function withMotion(element, edge, change, options = {}) {
  const before = shown(element), leave = before && !reduced() ? departure(element) : null;
  const result = change();
  const after = shown(element);
  if (before && !after) void leave?.play(edge, options);
  else if (!before && after) arrive(element, edge, options);
  return result;
}

// Every dialog on the page shrinks away over a fading backdrop when it closes, however it closes (close(), a
// method="dialog" form, Esc). The copy is taken just before it closes and played once it has.
const dialogExits = new WeakMap();
function snapshotDialog(dialog) {
  if (!(dialog instanceof HTMLDialogElement) || !dialog.open || dialogExits.has(dialog)) return;
  const exit = departure(dialog, { layer: '1000' });
  if (!exit) return;
  let backdrop = null;
  if (dialog.matches(':modal')) {
    const look = getComputedStyle(dialog, '::backdrop');
    backdrop = document.createElement('div');
    backdrop.className = 'motion-ghost';
    backdrop.setAttribute('aria-hidden', 'true');
    Object.assign(backdrop.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '999', background: look.backgroundColor || 'rgb(0 0 0 / .35)', backdropFilter: look.backdropFilter || 'none' });
  }
  dialogExits.set(dialog, { exit, backdrop });
  // A cancel that the page prevents leaves the dialog open: forget the copy.
  setTimeout(() => { if (dialog.open) dialogExits.delete(dialog); }, 0);
}
export function installDialogMotion(root = document) {
  if (root.__dialogMotion) return;
  root.__dialogMotion = true;
  const close = HTMLDialogElement.prototype.close;
  if (!close.__motion) {
    const wrapped = function (...args) { snapshotDialog(this); return close.apply(this, args); };
    wrapped.__motion = true;
    HTMLDialogElement.prototype.close = wrapped;
  }
  root.addEventListener('cancel', (event) => snapshotDialog(event.target), true);
  root.addEventListener('submit', (event) => {
    const method = event.submitter?.getAttribute('formmethod') || event.target.getAttribute('method');
    if (String(method).toLowerCase() === 'dialog') snapshotDialog(event.target.closest('dialog'));
  }, true);
  root.addEventListener('close', (event) => {
    const dialog = event.target, saved = dialogExits.get(dialog);
    if (!saved) return;
    dialogExits.delete(dialog);
    if (dialog.open) return;
    if (saved.backdrop) {
      document.body.append(saved.backdrop);
      saved.backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.exit, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {}).then(() => saved.backdrop.remove());
    }
    void saved.exit.play('grow');
  }, true);
}

// Content that replaces content in place (a filter, a settings category, a map) fades in. A middle view opening over
// the list (the reader, the graph, About this paper) passes `forward`: it moves in leftwards.
export function enterWorkspace(element, { forward = false } = {}) {
  if (!element) return;
  if (forward) arrive(element, 'forward');
  else arrive(element, 'none', { duration: 160 });
}
