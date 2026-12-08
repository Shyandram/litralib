import { mathSegments, validateLatex } from './math-policy.js?v=0.31.0-math-3';
let queue = Promise.resolve();
const seen = new WeakSet();
// One request per distinct expression per page: a page repeats the same symbols many times, and the
// server allows each account a limited number of renders a minute. A failed render is forgotten so a
// later pass can try again.
const rendered = new Map();
function svgFor(api, latex, display) {
  const key = `${display ? 'D' : 'I'}${latex}`;
  if (!rendered.has(key)) rendered.set(key, api('/api/math/render', { method: 'POST', body: { latex, display } }).then((result) => result.svg).catch((error) => { rendered.delete(key); throw error; }));
  return rendered.get(key);
}
export function renderMathIn(root, api) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
  while (walker.nextNode() && nodes.length < 600) {
    const node = walker.currentNode;
    if (seen.has(node) || node.parentElement?.closest('code, pre, textarea, input, button, .math-expression')) continue;
    seen.add(node); nodes.push(node);
  }
  let count = 0;
  for (const node of nodes) {
    const segments = mathSegments(node.nodeValue);
    if (!segments.some(item => item.latex !== undefined)) continue;
    const fragment = document.createDocumentFragment();
    for (const segment of segments) {
      if (segment.latex === undefined) { fragment.append(document.createTextNode(segment.text)); continue; }
      const host = document.createElement('span'); host.className = `math-expression ${segment.display ? 'math-display' : 'math-inline'}`;
      const fallback = document.createElement('code'); fallback.textContent = segment.original; host.append(fallback); fragment.append(host);
      if (++count > 60) continue;
      queue = queue.catch(() => {}).then(async () => {
        if (!host.isConnected) return;
        try {
          const latex = validateLatex(segment.latex);
          const svg = await svgFor(api, latex, segment.display);
          if (!host.isConnected) return;
          const img = document.createElement('img'); img.alt = latex; img.title = latex; img.decoding = 'async';
          const bytes = new TextEncoder().encode(svg); let binary = '';
          for (const byte of bytes) binary += String.fromCharCode(byte);
          // Inline math takes the surrounding text's size: the renderer draws 1000 viewBox units per em, so
          // the box height and the depth below the baseline come straight from the viewBox.
          const box = !segment.display && svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/);
          if (box) {
            const top = Number(box[2]), height = Number(box[4]);
            img.style.height = `${(height / 1000).toFixed(3)}em`; img.style.maxHeight = 'none';
            img.style.verticalAlign = `${(-(height + top) / 1000).toFixed(3)}em`; host.style.verticalAlign = 'baseline';
          }
          img.src = 'data:image/svg+xml;base64,' + btoa(binary); img.addEventListener('error', () => { img.remove(); fallback.hidden = false; });
          host.append(img); fallback.hidden = true;
        } catch { host.title = 'Math rendering unavailable; original LaTeX is shown.'; }
      });
    }
    node.replaceWith(fragment);
  }
}
