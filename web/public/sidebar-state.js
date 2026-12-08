import { withMotion } from './workspace-motion.js?v=4-shadow';
export function sidebarCollapseApplies(width, layout = 'auto') {
  return Number(width) > 760 || layout === 'horizontal';
}

export function initializeSidebarCollapse() {
  const key = 'litralib-sidebar-collapsed', app = document.querySelector('#app');
  const sidebar = document.querySelector('#library-sidebar'), toggle = document.querySelector('#sidebar-toggle');
  const resizer = document.querySelector('#left-panel-resizer');
  let collapsed = false;
  try { collapsed = localStorage.getItem(key) === 'true'; } catch {}
  function apply() {
    const available = sidebarCollapseApplies(window.innerWidth, document.documentElement.dataset.layout);
    const active = collapsed && available;
    toggle.hidden = !available;
    if (active && sidebar.contains(document.activeElement)) toggle.focus();
    app.classList.toggle('sidebar-collapsed', active);
    sidebar.inert = active;
    if (active) sidebar.setAttribute('aria-hidden', 'true'); else sidebar.removeAttribute('aria-hidden');
    resizer.inert = active;
    toggle.setAttribute('aria-expanded', String(!active));
    const label = active ? 'Expand library sidebar' : 'Collapse library sidebar';
    toggle.setAttribute('aria-label', label); toggle.title = label; toggle.dataset.tooltip = label;
  }
  // The sidebar slides out to the left edge and back in from it.
  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    try { localStorage.setItem(key, String(collapsed)); } catch {}
    withMotion(sidebar, 'left', apply);
  });
  window.addEventListener('resize', apply);
  window.addEventListener('storage', event => { if (event.key === key) { collapsed = event.newValue === 'true'; apply(); } });
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-layout'] });
  apply();
}
