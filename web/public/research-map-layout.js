// A deterministic spanning forest keeps cycles and shared dependencies finite.
// Non-tree relationships remain visible as cross-links; citations do not dictate hierarchy.
export function researchMapLayout(model) {
  const ids = new Set(model.nodes.map((node) => node.id));
  const children = new Map(),
    incoming = new Set();
  for (const edge of model.edges) {
    if (
      edge.kind === 'citation' ||
      !ids.has(edge.source) ||
      !ids.has(edge.target) ||
      edge.source === edge.target
    )
      continue;
    const list = children.get(edge.source) || [];
    if (!list.includes(edge.target)) list.push(edge.target);
    children.set(edge.source, list);
    incoming.add(edge.target);
  }
  const seen = new Set(),
    positions = {};
  let row = 0;
  const place = (id, depth) => {
    seen.add(id);
    const ys = [];
    for (const child of children.get(id) || [])
      if (!seen.has(child)) ys.push(place(child, depth + 1));
    const y = ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : row++ * 120;
    positions[id] = { x: depth * 270, y };
    return y;
  };
  for (const node of model.nodes)
    if (!incoming.has(node.id) && !seen.has(node.id)) {
      place(node.id, 0);
    }
  for (const node of model.nodes)
    if (!seen.has(node.id)) {
      place(node.id, 0);
    }
  return positions;
}

// Storyline order, left to right: motivations and challenges, the question and claims, ideas, experiments, the answer.
export const STORY_COLUMNS = { motivation: 0, challenge: 0, question: 1, subquestion: 1, claim: 1, idea: 2, statement: 2, experiment: 3, answer: 4, next: 4, note: 5 };
const COLUMN = 300, ROW = 120, STEP = 115, CLEAR_X = 220, CLEAR_Y = 105;
const columnOf = (type) => STORY_COLUMNS[type] ?? 5;
const clashes = (taken, point) => taken.some((p) => Math.abs(p.x - point.x) < CLEAR_X && Math.abs(p.y - point.y) < CLEAR_Y);

// Where a point added from the Storyline goes: its type's column, below every point of that type, clear of every
// stored position and every position shown on the map (occupied: [{ id, position }]). Moves nothing.
export function placePoint(draft, type, occupied = []) {
  const nodes = draft.canvas?.nodes || [], layout = draft.canvas?.layout || {};
  const at = (n) => layout[n.id] || n.position;
  const same = nodes.filter((n) => n.type === type).map(at).filter(Boolean);
  const point = { x: columnOf(type) * COLUMN, y: same.length ? Math.max(...same.map((p) => p.y)) + ROW : 0 };
  const taken = [...nodes.map(at), ...Object.values(layout), ...occupied.map((o) => o.position)].filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  for (let tries = 0; clashes(taken, point) && tries < 300; tries++) point.y += STEP;
  return point;
}

// Tidy up: every shown node in its storyline column, in storyline order; passages, their sources and papers in a band
// below every column, in Related-work order. model: researchMapModel(...); storyline: researchStoryline(...).
const BAND = new Set(['evidence', 'source', 'paper', 'collection']);
export function storylineLayout(model, storyline) {
  const shown = new Set(model.nodes.filter((n) => n.type !== 'empty' && !n.id.startsWith('more:')).map((n) => n.id));
  const positions = {}, heights = [];
  const put = (id, type) => {
    if (!shown.has(id) || positions[id]) return;
    const column = columnOf(type);
    heights[column] = (heights[column] || 0) + 1;
    positions[id] = { x: column * COLUMN, y: (heights[column] - 1) * ROW };
  };
  for (const section of storyline.sections) if (section.id !== 'related') for (const group of section.groups) for (const item of group.items) put(item.id, item.type);
  for (const item of storyline.notes) put(item.id, item.type);
  for (const n of model.nodes) if (!BAND.has(n.type)) put(n.id, n.type);
  const top = (Math.max(0, ...Array.from(heights, (h) => h || 0)) + 1) * ROW, columns = 6;
  let cell = 0;
  const band = (id) => {
    if (!shown.has(id) || positions[id]) return;
    const x = (cell % columns) * COLUMN, y = top + Math.floor(cell / columns) * ROW * 2;
    positions[id] = { x, y };
    if (shown.has('source:' + id) && !positions['source:' + id]) positions['source:' + id] = { x, y: y + ROW };
    cell++;
  };
  for (const group of storyline.sections.find((s) => s.id === 'related')?.groups || []) for (const item of group.items) band(item.id);
  for (const n of model.nodes) if (BAND.has(n.type)) band(n.id.startsWith('source:') && shown.has(n.id.slice(7)) ? n.id.slice(7) : n.id);
  return positions;
}

// A custom node counts as placed by hand when its saved place differs from its own position. One with no position of
// its own (an old map's, or one from Pi) was placed by the map's layout: every save copies what the map shows into the
// saved places, so its saved place cannot tell a drag from that copy, and Tidy up does not ask for it.
export function isHandPlaced(canvas, id) {
  const node = canvas?.nodes?.find((n) => n.id === id);
  if (!node?.position) return false;
  const at = canvas.layout?.[id];
  return Boolean(at) && (at.x !== node.position.x || at.y !== node.position.y);
}
