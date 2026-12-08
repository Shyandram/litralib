// Every change the Storyline makes to a research map, as pure functions: each takes a draft and returns a new draft and a
// sentence for the author. Nothing stored changes shape; the input is never changed; a refused edit returns its input.
//
// Connections the list makes are recognised by their ID and relation, so no marker is stored:
// - a point's own connection: `${pointId}-${LIST_TAG}` (or `…-${LIST_TAG}-2`, -3, … when taken), source = the point,
//   relation = RELATIONS[point type];
// - evidence filed under a point: `${findingId or paperId}-${pointId}`, relation 'supports'.
// A connection whose relation the author renamed, or whose ID would be too long, counts as the author's.
import { researchStoryline } from './research-storyline.js?v=1';
import { placePoint } from './research-map-layout.js?v=3';

export const PROMPTS = [
  { key: 'question', text: 'What are you asking?', section: 'introduction', example: 'for example: Do street trees cool city blocks during a heat wave?' },
  { key: 'motivation', text: 'Why does it matter?', section: 'introduction', example: 'for example: Cities are heating up faster than their buildings were designed for' },
  { key: 'challenge', text: 'What is hard or missing?', section: 'introduction', example: 'for example: Street-level temperatures are rarely measured' },
  { key: 'claim', text: 'What do you claim?', section: 'introduction', example: 'for example: Mature trees cool a street more than young ones' },
  { key: 'idea', text: 'What is your idea?', section: 'approach', example: 'for example: Compare paired streets with and without mature trees' },
  { key: 'experiment', text: 'How will you test it?', section: 'experiments', example: 'for example: Log temperatures on ten paired streets for one summer' },
  { key: 'answer', text: 'What is the answer so far?', section: 'conclusion', example: 'for example: Trees help, but less during a drought' },
  { key: 'next', text: 'What will you check next?', section: 'conclusion', example: 'for example: Check whether the effect holds in dry years' },
];
export const RELATIONS = { motivation: 'motivates', challenge: 'challenges', claim: 'answers', idea: 'addresses', experiment: 'tests', evidence: 'supports' };
export const LIST_TAG = '11ed00000000';
export const MESSAGES = {
  nodeLimit: 'This map has 60 points, the most it can hold. Delete one to add another.',
  edgeLimitAdded: 'Added without its connection: this map already has 180 connections, the most it can hold.',
  edgeLimitMoved: 'Moved without its connection: this map already has 180 connections, the most it can hold.',
  edgeLimitFile: 'This map already has 180 connections, the most it can hold. Remove one in the map view to file this here.',
  subquestionLimit: 'A map can ask up to 12 sub-questions.',
  empty: 'A point needs some text. To remove it, choose Delete.',
  blocked: (a, b) => `“${a}” comes after “${b}” because they are connected on the map. Change that connection in the map view to reorder.`,
  notFileable: 'Evidence can be filed under a challenge or a claim.',
  connectedOnMap: 'This is connected on the map. Remove that connection in the map view.',
  filedWithPaper: (count) => count > 1
    ? `This passage was filed here with its paper, so the paper and its ${count} passages left this point.`
    : 'This passage was filed here with its paper, so the paper left this point with it.',
  keepQuestion: "The map's question can be changed but not deleted.",
  mapLevelFirst: "The map's own question, working answer and next check always come first under their prompt.",
};

const MAX_NODES = 60, MAX_EDGES = 180, MAX_SUBQUESTIONS = 12;
const ID = /^[a-f0-9-]{20,80}$/i;
const UNTITLED = 'Untitled research map';
const FILEABLE = ['challenge', 'claim'];
const body = (text) => (typeof text === 'string' ? text.trim() : '');
const refuse = (draft, message = '') => ({ draft, changed: false, id: '', message });
const done = (draft, id, message = '') => ({ draft, changed: true, id, message });
// A map without a canvas, or one that keeps the classic layout, has the map's question, answer and next check on it.
const classic = (draft) => !draft.canvas || draft.canvas.includeLegacy === true;
const nodesOf = (draft) => draft.canvas?.nodes || [];
const edgesOf = (draft) => draft.canvas?.edges || [];
const findNode = (draft, id) => nodesOf(draft).find((n) => n.id === id);
const listBase = (pointId) => pointId + '-' + LIST_TAG;
const newest = (draft, type) => nodesOf(draft).filter((n) => n.type === type).at(-1)?.id || '';
const ensureCanvas = (draft) => (draft.canvas ||= { version: 1, includeLegacy: true, nodes: [], edges: [] });

// Endpoints a strict save accepts (normalizeResearchCanvas).
function endpoints(draft) {
  const set = new Set([
    ...nodesOf(draft).map((n) => n.id),
    ...(draft.findings || []).flatMap((f) => [f.id, 'source:' + f.id]),
    ...(draft.paperIds || []).map((p) => 'paper:' + p),
    ...(draft.subquestions || []).map((q) => q.id),
  ]);
  if (draft.answer) set.add('answer');
  if (draft.nextSteps) set.add('next');
  if (draft.canvas?.includeLegacy === true) for (const key of ['question', 'answer', 'next']) set.add(key);
  return set;
}
function freshId(draft, uuid) {
  const used = new Set([...endpoints(draft), ...edgesOf(draft).map((e) => e.id)]);
  let value, tries = 0;
  do value = uuid(); while ((used.has(value) || !ID.test(value)) && tries++ < 50);
  return value;
}
// The one place a connection is written. Returns 'added', 'skipped' (not a valid endpoint, a loop, or the same
// [source, target, relation] already exists) or 'limit'.
function connect(draft, source, target, relation, base, { suffix = true, uuid = () => crypto.randomUUID() } = {}) {
  const ends = endpoints(draft), canvas = draft.canvas;
  if (!canvas || !source || !target || source === target || !ends.has(source) || !ends.has(target)) return 'skipped';
  if (canvas.edges.some((e) => e.source === source && e.target === target && body(e.relation).slice(0, 80) === relation)) return 'skipped';
  if (canvas.edges.length >= MAX_EDGES) return 'limit';
  const taken = new Set([...canvas.edges.map((e) => e.id), ...ends]);
  let id = base;
  if (suffix) for (let n = 2; taken.has(id) && n < 400; n++) id = base + '-' + n;
  if (taken.has(id) || id.length > 80 || !ID.test(id)) {
    let tries = 0;
    do id = uuid(); while ((taken.has(id) || !ID.test(id)) && tries++ < 50);
  }
  canvas.edges.push({ id, source, target, relation });
  return 'added';
}
const storyItems = (draft) => {
  const story = researchStoryline(draft);
  return [...story.sections.filter((s) => s.id !== 'related').flatMap((s) => s.groups.flatMap((g) => g.items)), ...story.notes];
};
const related = (draft, papers = []) => researchStoryline(draft, papers).sections.find((s) => s.id === 'related').groups;

// 'question' on a classic map; on a free canvas the first Question node in storyline order, or '' when there is none.
export function mapQuestionId(draft) {
  if (classic(draft)) return 'question';
  return researchStoryline(draft).sections[0].groups.find((g) => g.id === 'question').items.find((i) => i.type === 'question')?.id || '';
}

// What a point of this type connects to: the map's question, or what it was added under, or for an experiment the
// newest idea, else the newest claim. `under` counts only for an idea under a challenge, or an experiment under a claim
// or idea. '' when there is nothing to connect to.
export function impliedTarget(draft, type, under = '') {
  const kind = under ? findNode(draft, under)?.type : '';
  if (['motivation', 'challenge', 'claim'].includes(type)) return mapQuestionId(draft);
  if (type === 'idea') return kind === 'challenge' ? under : mapQuestionId(draft);
  if (type === 'experiment') return ['claim', 'idea'].includes(kind) ? under : newest(draft, 'idea') || newest(draft, 'claim');
  return '';
}

// The connection the list made for this point, while both its ID and its relation still follow the rule.
export function isListEdge(edge, node) {
  if (!edge || !node || edge.source !== node.id || !RELATIONS[node.type] || edge.relation !== RELATIONS[node.type]) return false;
  const base = listBase(node.id);
  return edge.id === base || (edge.id.startsWith(base + '-') && /^\d+$/.test(edge.id.slice(base.length + 1)));
}

// Evidence the list filed under a point.
export function isListEvidenceEdge(edge) {
  if (!edge || edge.relation !== RELATIONS.evidence || typeof edge.source !== 'string') return false;
  return edge.id === edge.source.replace(/^paper:/, '') + '-' + edge.target;
}

export function addPoint(draft, key, text, { under = '', occupied = [], uuid = () => crypto.randomUUID() } = {}) {
  const value = body(text);
  if (!PROMPTS.some((p) => p.key === key) || !value) return refuse(draft);
  const next = structuredClone(draft);
  if (key === 'question' && classic(draft)) {
    if ((draft.subquestions || []).length >= MAX_SUBQUESTIONS) return refuse(draft, MESSAGES.subquestionLimit);
    const id = freshId(next, uuid);
    (next.subquestions ||= []).push({ id, text: value.slice(0, 500) });
    return done(next, id);
  }
  if ((key === 'answer' || key === 'next') && classic(draft)) {
    const field = key === 'answer' ? 'answer' : 'nextSteps';
    if (!draft[field]) {
      next[field] = value.slice(0, key === 'answer' ? 8000 : 4000);
      return done(next, key);
    }
  }
  if (nodesOf(draft).length >= MAX_NODES) return refuse(draft, MESSAGES.nodeLimit);
  const canvas = ensureCanvas(next);
  const id = freshId(next, uuid), label = value.slice(0, 800);
  const target = impliedTarget(next, key, under);
  const position = placePoint(next, key, occupied);
  canvas.nodes.push({ id, type: key, label, details: '', interpretation: '', origin: 'user', ...(key === 'experiment' ? { experimentStatus: 'planned' } : {}), position: { x: position.x, y: position.y } });
  if (key === 'question' && next.question === UNTITLED) next.question = label;
  let message = '';
  if (RELATIONS[key] && target && connect(next, id, target, RELATIONS[key], listBase(id), { uuid }) === 'limit') message = MESSAGES.edgeLimitAdded;
  // When the new point becomes the map's question, points with no connection at all get the one their place implies.
  // Any other new point connects only itself: an unrelated edit adds no connection elsewhere.
  if (mapQuestionId(next) === id) for (const other of canvas.nodes) {
    if (other.id === id || !RELATIONS[other.type] || canvas.edges.some((e) => e.source === other.id || e.target === other.id)) continue;
    if (impliedTarget(next, other.type) === id) connect(next, other.id, id, RELATIONS[other.type], listBase(other.id), { uuid });
  }
  return done(next, id, message);
}

export function editPoint(draft, id, text) {
  const value = body(text);
  if (!value) return refuse(draft, MESSAGES.empty);
  const next = structuredClone(draft);
  const write = (holder, field, limit) => {
    if (holder[field] === value.slice(0, limit)) return refuse(draft);
    holder[field] = value.slice(0, limit);
    return done(next, id);
  };
  const point = findNode(next, id);
  if (point) return write(point, 'label', 800);
  if (id === 'question') return write(next, 'question', 800);
  if (id === 'answer') return write(next, 'answer', 8000);
  if (id === 'next') return write(next, 'nextSteps', 4000);
  const sub = (next.subquestions || []).find((q) => q.id === id);
  if (sub) return write(sub, 'text', 500);
  return refuse(draft);
}

// Order inside a group comes from connections, then position, so a move swaps two neighbours' places on the map.
const typeOrder = (draft, type) => storyItems(draft).filter((i) => i.type === type).map((i) => i.id);
export function movePoint(draft, id, direction, { occupied = [] } = {}) {
  void occupied;
  const step = direction < 0 ? -1 : 1;
  const subs = draft.subquestions || [], at = subs.findIndex((q) => q.id === id);
  if (at >= 0) {
    if (!subs[at + step]) return refuse(draft);
    const next = structuredClone(draft);
    [next.subquestions[at], next.subquestions[at + step]] = [next.subquestions[at + step], next.subquestions[at]];
    return done(next, id);
  }
  const point = findNode(draft, id);
  if (!point) return refuse(draft);
  const order = typeOrder(draft, point.type), index = order.indexOf(id), other = order[index + step];
  if (index < 0 || !other) return refuse(draft);
  // The map's own question, answer and next check are not nodes and keep their place at the top of the group.
  if (!findNode(draft, other)) return refuse(draft, MESSAGES.mapLevelFirst);
  const [first, second] = step < 0 ? [other, id] : [id, other];
  const blocked = () => refuse(draft, MESSAGES.blocked(findNode(draft, second).label, findNode(draft, first).label));
  if (edgesOf(draft).some((e) => (e.source === first && e.target === second) || (e.source === second && e.target === first))) return blocked();
  const next = structuredClone(draft), canvas = next.canvas;
  const a = findNode(next, id), b = findNode(next, other);
  const place = (n) => canvas.layout?.[n.id] || n.position || null;
  const set = (n, at) => {
    n.position = { x: at.x, y: at.y };
    if (canvas.layout && Object.hasOwn(canvas.layout, n.id)) canvas.layout[n.id] = { x: at.x, y: at.y };
  };
  const pa = place(a), pb = place(b);
  if (pa && pb) { set(a, pb); set(b, pa); }
  else if (!pa && !pb) {
    const ia = canvas.nodes.indexOf(a), ib = canvas.nodes.indexOf(b);
    [canvas.nodes[ia], canvas.nodes[ib]] = [b, a];
  } else {
    // One has no place yet (it sorts after every placed point): it takes the other's place, the other goes below it.
    const [placed, loose] = pa ? [a, b] : [b, a], at = place(placed);
    set(loose, at);
    set(placed, { x: at.x, y: at.y + 120 });
  }
  const after = typeOrder(next, point.type);
  if (after.indexOf(id) !== index + step || after.indexOf(other) !== index) return blocked();
  return done(next, id);
}

// Moving a point to another prompt changes its type and replaces only the connection the list made for it.
export function changePrompt(draft, id, key) {
  const point = findNode(draft, id);
  if (!point || !PROMPTS.some((p) => p.key === key) || point.type === key) return refuse(draft);
  const filed = new Set(evidenceUnder(draft, id).map((i) => i.id));
  const next = structuredClone(draft), moved = findNode(next, id);
  next.canvas.edges = next.canvas.edges.filter((e) => !isListEdge(e, point));
  moved.type = key;
  if (key === 'experiment') moved.experimentStatus = 'planned';
  else delete moved.experimentStatus;
  const messages = [];
  const target = impliedTarget(next, key);
  if (RELATIONS[key] && target && connect(next, id, target, RELATIONS[key], listBase(id)) === 'limit') messages.push(MESSAGES.edgeLimitMoved);
  if (filed.size && !FILEABLE.includes(key)) {
    const background = new Set((related(next).find((g) => g.id === 'background')?.items || []).map((i) => i.id));
    const count = [...filed].filter((item) => background.has(item)).length;
    if (count) messages.push(`${count === 1 ? '1 passage' : count + ' passages'} filed under it now ${count === 1 ? 'appears' : 'appear'} under Background.`);
  }
  return done(next, id, messages.join(' '));
}

export function deletePoint(draft, id) {
  if (id === 'question') return refuse(draft, MESSAGES.keepQuestion);
  const next = structuredClone(draft);
  const prune = (key) => {
    if (!next.canvas) return;
    next.canvas.edges = next.canvas.edges.filter((e) => e.source !== key && e.target !== key);
    if (next.canvas.layout) delete next.canvas.layout[key];
  };
  if (findNode(draft, id)) {
    next.canvas.nodes = next.canvas.nodes.filter((n) => n.id !== id);
    prune(id);
    return done(next, id);
  }
  if ((draft.subquestions || []).some((q) => q.id === id)) {
    next.subquestions = next.subquestions.filter((q) => q.id !== id);
    for (const f of next.findings || []) if (f.subquestionId === id) f.subquestionId = '';
    prune(id);
    return done(next, id);
  }
  if ((id === 'answer' && draft.answer) || (id === 'next' && draft.nextSteps)) {
    next[id === 'answer' ? 'answer' : 'nextSteps'] = '';
    // A classic map still shows its answer and next check without text, so their connections and place stay. The list
    // never connects anything to them, so nothing there is the list's to remove.
    if (draft.canvas?.includeLegacy !== true) prune(id);
    return done(next, id);
  }
  return refuse(draft);
}

// The question asked before a delete (item: the point's row, for its label). The working answer and the next check
// quote their text (cut at 80 characters), and say their connections go too only when deletePoint removes some: a
// map with connections to them that is not a classic map (a classic map keeps them).
const QUOTED = 80;
export function deleteQuestion(draft, id, item) {
  if (id !== 'answer' && id !== 'next') return `Delete “${item?.label || 'this point'}”? Its connections are removed too.`;
  const text = String((id === 'answer' ? draft.answer : draft.nextSteps) || '').trim().replace(/\s+/g, ' ');
  const quoted = text.length > QUOTED ? text.slice(0, QUOTED).trimEnd() + '…' : text;
  const connected = Boolean(draft.canvas) && draft.canvas.includeLegacy !== true && (draft.canvas.edges || []).some((e) => e.source === id || e.target === id);
  return `Delete the ${id === 'answer' ? 'working answer' : 'next check'} “${quoted}”? ${connected ? 'Its text and its connections on the map are removed.' : 'Its text is removed.'}`;
}

// Whether the list asks before deleting: anything a delete would lose besides the point's own line and the
// connection the list made for it. writer: false when nothing can be linked from Writer, true when the point is
// written there, null when that is not known (so it asks).
export function needsConfirm(draft, id, { writer = false, papers = [] } = {}) {
  if (id === 'answer') return Boolean(draft.answer);
  if (id === 'next') return Boolean(draft.nextSteps);
  if (writer !== false || evidenceUnder(draft, id, papers).length) return true;
  const point = findNode(draft, id);
  if (point) {
    if (body(point.details) || body(point.interpretation)) return true;
    return edgesOf(draft).some((e) => (e.source === id || e.target === id) && !isListEdge(e, point));
  }
  if ((draft.subquestions || []).some((q) => q.id === id))
    return (draft.findings || []).some((f) => f.subquestionId === id) || edgesOf(draft).some((e) => e.source === id || e.target === id);
  return false;
}

// The passages and papers listed under a challenge or claim in Related work.
export function evidenceUnder(draft, pointId, papers = []) {
  return related(draft, papers).find((g) => g.id === pointId)?.items || [];
}

// endpoint: a saved passage's ID, or 'paper:<id>' for a paper of the map.
export function fileEvidence(draft, endpoint, pointId) {
  const point = findNode(draft, pointId);
  if (!point || !FILEABLE.includes(point.type)) return refuse(draft, MESSAGES.notFileable);
  const paperId = typeof endpoint === 'string' && endpoint.startsWith('paper:') ? endpoint.slice(6) : '';
  if (paperId ? !(draft.paperIds || []).includes(paperId) : !(draft.findings || []).some((f) => f.id === endpoint)) return refuse(draft);
  if (evidenceUnder(draft, pointId).some((i) => i.id === endpoint) || edgesOf(draft).some((e) => e.source === endpoint && e.target === pointId && e.relation === RELATIONS.evidence)) return refuse(draft);
  if (edgesOf(draft).length >= MAX_EDGES) return refuse(draft, MESSAGES.edgeLimitFile);
  const next = structuredClone(draft);
  if (connect(next, endpoint, pointId, RELATIONS.evidence, (paperId || endpoint) + '-' + pointId, { suffix: false }) !== 'added') return refuse(draft);
  return done(next, endpoint);
}

// Removes evidence the list filed under a point. Evidence connected by hand stays, and the author is told where to change it.
// A passage that is there because the list filed its paper leaves with that paper (and so do the paper's other passages).
export function unfileEvidence(draft, endpoint, pointId) {
  const paperId = (draft.findings || []).find((f) => f.id === endpoint)?.evidence?.paperId;
  const viaPaper = paperId ? 'paper:' + paperId : '';
  const listed = edgesOf(draft).filter((e) => e.target === pointId && isListEvidenceEdge(e) && (e.source === endpoint || (viaPaper && e.source === viaPaper)));
  const mine = new Set(listed.map((e) => e.id));
  const next = structuredClone(draft);
  if (next.canvas) next.canvas.edges = next.canvas.edges.filter((e) => !mine.has(e.id));
  if (evidenceUnder(next, pointId).some((i) => i.id === endpoint)) return refuse(draft, MESSAGES.connectedOnMap);
  if (!mine.size) return refuse(draft);
  if (!listed.some((e) => e.source === viaPaper)) return done(next, endpoint);
  const left = new Set(evidenceUnder(next, pointId).map((i) => i.id));
  const count = evidenceUnder(draft, pointId).filter((i) => i.type === 'evidence' && !left.has(i.id)).length;
  return done(next, endpoint, MESSAGES.filedWithPaper(count));
}

// Points evidence can be filed under: challenges, then claims, in storyline order.
export function filingPoints(map) {
  const intro = researchStoryline(map).sections[0].groups;
  return ['challenges', 'claims'].flatMap((g) => intro.find((x) => x.id === g).items.map(({ id, type, label }) => ({ id, type, label })));
}

// The Storyline as the list shows it: each section's prompts with their rows and add lines, the read-only groups
// (Related work, Statements) and the Notes. storyline: researchStoryline(draft, papers). Changes nothing.
const PROMPT_GROUPS = { question: 'question', motivation: 'motivations', challenge: 'challenges', claim: 'claims', idea: 'ideas', experiment: 'experiments', answer: 'answer', next: 'next' };
const LINES = { challenge: ['idea', 'evidence'], claim: ['test', 'evidence'], idea: ['test'] };
const MAP_LEVEL = ['question', 'answer', 'next'];
export function researchPrompts(draft, storyline = researchStoryline(draft), { atNodeLimit = nodesOf(draft).length >= MAX_NODES, subquestionsFull = (draft.subquestions || []).length >= MAX_SUBQUESTIONS } = {}) {
  const groups = new Map(storyline.sections.flatMap((s) => s.groups.map((g) => [s.id + ':' + g.id, g])));
  const filed = new Map(storyline.sections.find((s) => s.id === 'related').groups.filter((g) => g.pointType).map((g) => [g.id, g.items]));
  const custom = new Set(nodesOf(draft).map((n) => n.id));
  const row = (item) => ({
    ...item,
    editable: true,
    movable: !MAP_LEVEL.includes(item.id),
    moveTo: custom.has(item.id) ? PROMPTS.map((p) => p.key).filter((key) => key !== item.type) : [],
    evidence: FILEABLE.includes(item.type) ? filed.get(item.id) || [] : [],
    lines: LINES[item.type] || [],
  });
  const closed = (reason) => ({ allowed: false, reason });
  const add = (key) => {
    if (key === 'question' && classic(draft)) return subquestionsFull ? closed(MESSAGES.subquestionLimit) : { allowed: true, reason: '' };
    if (key === 'answer' && classic(draft) && !draft.answer) return { allowed: true, reason: '' };
    if (key === 'next' && classic(draft) && !draft.nextSteps) return { allowed: true, reason: '' };
    return atNodeLimit ? closed(MESSAGES.nodeLimit) : { allowed: true, reason: '' };
  };
  const prompt = (p) => ({ key: p.key, text: p.text, example: p.example, rows: (groups.get(p.section + ':' + PROMPT_GROUPS[p.key])?.items || []).map(row), add: add(p.key) });
  const section = (id) => storyline.sections.find((s) => s.id === id);
  const prompted = (id) => ({ id, title: section(id).title, missing: '', prompts: PROMPTS.filter((p) => p.section === id).map(prompt), groups: [] });
  const approach = prompted('approach');
  approach.groups = [{ ...groups.get('approach:statements'), missing: '', addType: '', items: groups.get('approach:statements').items.map(row) }];
  return {
    sections: [prompted('introduction'), { id: 'related', title: section('related').title, missing: section('related').missing, prompts: [], groups: section('related').groups }, approach, prompted('experiments'), prompted('conclusion')],
    notes: storyline.notes.map(row),
  };
}

// What "Add evidence" under a point offers for a query, at most 8: the map's saved passages, then excerpts from its
// papers not kept yet (abstracts, highlights, and saved insights only while current), then the map's papers. Every
// lower-cased query word must appear in the title, text or note. Anything already under the point is left out.
// papers: the research evidence contexts the page holds (GET /api/research/evidence).
const EXCERPT_FIELDS = ['abstract', 'problem', 'method', 'contributions', 'results', 'limitations', 'takeaways', 'highlights'];
const CHOICES = 8;
export function evidenceChoices(draft, papers = [], pointId, query = '') {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...parts) => {
    const text = parts.join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const under = new Set(evidenceUnder(draft, pointId, papers).map((item) => item.id));
  const findings = draft.findings || [], titles = new Map(papers.map((p) => [p.id, p.title]));
  const choices = [];
  for (const f of findings) {
    if (under.has(f.id)) continue;
    const title = f.evidence?.source?.title || titles.get(f.evidence?.paperId) || 'Source paper', text = f.evidence?.quote || '';
    if (matches(title, text, f.note || '')) choices.push({ kind: 'passage', key: f.id, title, text });
  }
  for (const paper of papers) {
    for (const field of EXCERPT_FIELDS) {
      const insight = field !== 'abstract' && field !== 'highlights';
      if (insight && paper.status !== 'current') continue;
      (paper.fields?.[field] || []).forEach((quote, index) => {
        const version = paper.versions?.[field];
        if (findings.some((f) => f.evidence?.paperId === paper.id && f.evidence.field === field && f.evidence.index === index && f.evidence.version === version)) return;
        const title = paper.title || 'Library paper';
        if (!matches(title, quote)) return;
        choices.push({ kind: 'excerpt', key: `${paper.id}/${field}/${index}`, title, text: quote, evidence: {
          paperId: paper.id, field, index, quote, version,
          kind: field === 'abstract' ? 'abstract' : field === 'highlights' ? 'highlight' : 'insight',
          source: paper.fieldSources?.[field]?.[index] || (field === 'abstract' ? paper.source : paper.insightSource),
          state: insight && paper.status === 'outdated' ? 'outdated' : 'current',
        } });
      });
    }
  }
  for (const paperId of draft.paperIds || []) {
    const key = 'paper:' + paperId;
    if (!titles.has(paperId) || under.has(key)) continue;
    const title = titles.get(paperId) || 'Library paper';
    if (matches(title)) choices.push({ kind: 'paper', key, title, text: '' });
  }
  return choices.slice(0, CHOICES);
}
