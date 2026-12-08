export const DEFAULT_PANEL_WIDTHS = Object.freeze({ left: 320, right: 410 });
export const PANEL_LIMITS = Object.freeze({ left: [240, 480], right: [320, 640] });
export function normalizePanelWidths(value = {}) {
  return Object.fromEntries(Object.entries(PANEL_LIMITS).map(([side, [min, max]]) => {
    const width = Number(value?.[side]);
    return [side, Number.isFinite(width) && width > 0 ? Math.round(Math.max(min, Math.min(max, width))) : DEFAULT_PANEL_WIDTHS[side]];
  }));
}
export function effectivePanelWidths(value, viewport) {
  const widths = normalizePanelWidths(value);
  // Preserve room for the paper list without discarding the saved preference.
  if (viewport > 1180) {
    widths.left = Math.min(widths.left, Math.max(240, viewport - widths.right - 500));
    widths.right = Math.min(widths.right, viewport - widths.left - 500);
  } else widths.left = Math.min(widths.left, Math.max(240, viewport - 400));
  return widths;
}

export function initializePanelWidths() {
  const key = "paperlib-panel-widths";
  let widths;
  try { widths = normalizePanelWidths(JSON.parse(localStorage.getItem(key))); } catch { widths = normalizePanelWidths(); }
  const root = document.documentElement;
  const apply = (save = false) => {
    const effective = effectivePanelWidths(widths, window.innerWidth);
    for (const side of ["left", "right"]) {
      root.style.setProperty(`--${side}-panel-width`, `${effective[side]}px`);
      const input = document.querySelector(`#${side}-panel-width`);
      input.value = widths[side];
      document.querySelector(`#${side}-panel-width-output`).value = `${widths[side]} px`;
      const handle = document.querySelector(`#${side}-panel-resizer`);
      handle.setAttribute("aria-valuemin", PANEL_LIMITS[side][0]);
      handle.setAttribute("aria-valuemax", PANEL_LIMITS[side][1]);
      handle.setAttribute("aria-valuenow", effective[side]);
      handle.setAttribute("aria-valuetext", `${effective[side]} pixels`);
    }
    if (save) try { localStorage.setItem(key, JSON.stringify(widths)); } catch {}
  };
  for (const side of ["left", "right"]) {
    const handle = document.querySelector(`#${side}-panel-resizer`);
    const update = (width) => { widths = normalizePanelWidths({ ...widths, [side]: width }); apply(true); };
    document.querySelector(`#${side}-panel-width`).addEventListener("input", (event) => update(event.target.value));
    handle.addEventListener("dblclick", () => update(DEFAULT_PANEL_WIDTHS[side]));
    handle.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
      event.preventDefault();
      update(event.key === "Home" ? DEFAULT_PANEL_WIDTHS[side] : widths[side] + (event.key === "ArrowRight" ? 10 : -10) * (side === "left" ? 1 : -1));
    });
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault(); handle.setPointerCapture(event.pointerId);
      const start = event.clientX;
      const original = effectivePanelWidths(widths, window.innerWidth)[side];
      root.classList.add("resizing-panels");
      const move = (next) => update(original + (next.clientX - start) * (side === "left" ? 1 : -1));
      const stop = () => {
        root.classList.remove("resizing-panels");
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
        handle.removeEventListener("lostpointercapture", stop);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
      handle.addEventListener("lostpointercapture", stop);
    });
  }
  document.querySelector("#reset-panel-widths").addEventListener("click", () => { widths = { ...DEFAULT_PANEL_WIDTHS }; apply(true); });
  window.addEventListener("resize", () => apply());
  apply();
}
