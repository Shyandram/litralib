const minimum = 33, maximum = 64, defaultWidth = 42;

export function splitPreview(separator) {
  const panel = separator.parentElement;
  let percent = defaultWidth;
  function apply(value) {
    percent = Math.min(maximum, Math.max(minimum, Math.round(value)));
    panel.style.setProperty("--preview-width", `${percent}%`);
    separator.setAttribute("aria-valuenow", String(percent));
    separator.setAttribute("aria-valuetext", `${percent}% preview width`);
  }
  separator.setAttribute("aria-valuemin", String(minimum));
  separator.setAttribute("aria-valuemax", String(maximum));
  separator.addEventListener("keydown", event => {
    const next = ({ ArrowLeft: percent + 3, ArrowRight: percent - 3, Home: minimum, End: maximum })[event.key];
    if (next === undefined) return;
    event.preventDefault();
    apply(next);
  });
  function drag(event) {
    const bounds = panel.getBoundingClientRect();
    if (bounds.width) apply(((bounds.right - event.clientX) / bounds.width) * 100);
  }
  separator.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    separator.setPointerCapture(event.pointerId);
    separator.focus({ preventScroll: true });
    drag(event);
  });
  separator.addEventListener("pointermove", event => {
    if (separator.hasPointerCapture(event.pointerId)) drag(event);
  });
  apply(percent);
  return {
    toggleWidth() { apply(percent >= 54 ? defaultWidth : 60); },
    show(visible) { separator.hidden = !visible; },
  };
}
