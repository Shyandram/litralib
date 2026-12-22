// The monthly magazine's documents: one issue (typed blocks, each with its evidence) and its Complete Index.
// Validation returns a clean copy with known fields only and names the place of the first problem. Text stays plain
// text here and in the reader; nothing in an issue is markup.
export const MAGAZINE_ID = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAGAZINE_LIMITS = { blocks: 400, blockText: 6000, refs: 300, figures: 60, indexPapers: 20_000 };
export const SOURCE_TYPES = ['conference', 'journal', 'preprint', 'repository'];
export const LICENSES = ['CC0', 'CC BY', 'CC BY-SA', 'permission'];
const STATUSES = ['preprint', 'accepted', 'proceedings', 'journal', 'background', 'date-uncertain'];
const DATE_KINDS = ['preprint', 'accepted', 'proceedings', 'journal'];
const SECTION_KINDS = ['editorial', 'overview', 'feature', 'highlights', 'in-depth', 'proceedings', 'updates', 'references'];
const TOPIC_KINDS = ['feature', 'highlights'];
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/, KEY = /^[A-Za-z][A-Za-z0-9]{0,15}$/, SHA = /^[a-f0-9]{64}$/;
const TAIPEI = 8 * 60 * 60 * 1000;

const fail = (path, message) => { throw Object.assign(new Error(`${path}: ${message}`), { status: 400, code: 'MAGAZINE_INVALID', path }); };
const object = (value, path) => (value && typeof value === 'object' && !Array.isArray(value) ? value : fail(path, 'must be an object.'));
const list = (value, path, max, min = 0) => (Array.isArray(value) && value.length >= min && value.length <= max ? value : fail(path, `must be a list of ${min}–${max} items.`));
const string = (value, path, max, min = 0) => (typeof value === 'string' && value.length <= max && value.trim().length >= min ? value : fail(path, `must be text of ${min}–${max} characters.`));
const oneOf = (value, path, allowed) => (allowed.includes(value) ? value : fail(path, `must be one of ${allowed.join(', ')}.`));
const integer = (value, path, min, max) => (Number.isInteger(value) && value >= min && value <= max ? value : fail(path, `must be a whole number from ${min} to ${max}.`));
const boolean = (value, path) => (typeof value === 'boolean' ? value : fail(path, 'must be true or false.'));
const nodeId = (value, path) => (typeof value === 'string' && NODE_ID.test(value) ? value : fail(path, 'must be a short lower-case id.'));
const sha = (value, path, optional = false) => ((optional && value === '') || (typeof value === 'string' && SHA.test(value)) ? value : fail(path, 'must be a SHA-256 value.'));
const day = (value, path) => (value === '' || (typeof value === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(value) && Number.isFinite(Date.parse(value))) ? value : fail(path, 'must be a date.'));
const instant = (value, path, optional = false) => ((optional && value === '') || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))) ? value : fail(path, 'must be a time.'));
function link(value, path, optional = false) {
  if (optional && value === '') return value;
  let url = null;
  try { url = new URL(string(value, path, 2048, 1)); } catch { /* reported below */ }
  return url?.protocol === 'https:' && !url.username && !url.password ? value : fail(path, 'must be an https link.');
}

// The previous calendar month in Taipei: from its first midnight up to, not including, the first of the issue's month.
export function issueWindow(id) {
  if (typeof id !== 'string' || !MAGAZINE_ID.test(id)) fail('id', 'must be a month such as 2026-12.');
  const [year, month] = id.split('-').map(Number);
  return { from: new Date(Date.UTC(year, month - 2, 1) - TAIPEI).toISOString(), to: new Date(Date.UTC(year, month - 1, 1) - TAIPEI).toISOString() };
}

const plain = (content) => content.map((part) => part.text ?? '').join('');
export function blockText(block) {
  if (block.type === 'text' || block.type === 'heading') return plain(block.content);
  if (block.type === 'list') return block.items.map(plain).join('\n');
  if (block.type === 'table') return [block.caption, block.columns.join(' '), ...block.rows.map((row) => row.map((cell) => plain(cell.content)).join(' '))].join('\n');
  if (block.type === 'chart') return [block.caption, ...block.bars.map((bar) => `${bar.label} ${bar.value} ${block.unit}`)].join('\n');
  return '';
}
export const articleWords = (section) => [section.title, section.standfirst, ...section.blocks.map(blockText)].join(' ').split(/\s+/).filter(Boolean).length;

function rich(value, path, refs) {
  return list(value, path, 200, 1).map((part, index) => {
    const at = `${path}[${index}]`;
    object(part, at);
    if (part.ref === undefined) return { text: string(part.text, `${at}.text`, MAGAZINE_LIMITS.blockText) };
    return { ref: known(refs, part.ref, `${at}.ref`) };
  });
}
const known = (items, key, path) => (typeof key === 'string' && Object.hasOwn(items, key) ? key : fail(path, 'names something this issue does not have.'));

function quoteEvidence(value, path, refs) {
  const basis = oneOf(value.basis, `${path}.basis`, ['fulltext', 'abstract']);
  return {
    kind: 'quote', ref: known(refs, value.ref, `${path}.ref`), basis,
    page: basis === 'abstract' ? (value.page === null ? null : fail(`${path}.page`, 'must be null for an abstract.')) : integer(value.page, `${path}.page`, 1, 5000),
    quote: string(value.quote, `${path}.quote`, 1200, 1),
  };
}
function evidenceList(value, path, refs) {
  return list(value, path, 40).map((item, index) => {
    const at = `${path}[${index}]`;
    const kind = oneOf(object(item, at).kind, `${at}.kind`, ['quote', 'derived', 'count']);
    if (kind === 'quote') return quoteEvidence(item, at, refs);
    if (kind === 'count') return { kind, source: oneOf(item.source, `${at}.source`, ['weekly', 'index']), method: string(item.method, `${at}.method`, 200, 1), value: integer(item.value, `${at}.value`, 0, 1_000_000) };
    const names = new Set();
    return {
      kind, formula: string(item.formula, `${at}.formula`, 200, 1), result: string(item.result, `${at}.result`, 40, 1),
      inputs: list(item.inputs, `${at}.inputs`, 12, 1).map((input, n) => {
        const place = `${at}.inputs[${n}]`;
        const name = /^[a-z][a-z0-9_]{0,15}$/.test(object(input, place).name) && !names.has(input.name) ? input.name : fail(`${place}.name`, 'must be a unique lower-case name.');
        names.add(name);
        return { name, value: string(input.value, `${place}.value`, 40, 1), evidence: quoteEvidence(object(input.evidence, `${place}.evidence`), `${place}.evidence`, refs) };
      }),
    };
  });
}

function block(value, path, { refs, figures, ids }) {
  object(value, path);
  const id = nodeId(value.id, `${path}.id`);
  if (ids.has(id)) fail(`${path}.id`, 'is used twice.');
  ids.add(id);
  const type = oneOf(value.type, `${path}.type`, ['text', 'heading', 'list', 'table', 'figure', 'chart']);
  const clean = { id, type, origin: oneOf(value.origin, `${path}.origin`, ['ai', 'edited', 'human']), evidence: evidenceList(value.evidence, `${path}.evidence`, refs) };
  if (type === 'text' || type === 'heading') clean.content = rich(value.content, `${path}.content`, refs);
  if (type === 'list') clean.items = list(value.items, `${path}.items`, 60, 1).map((item, index) => rich(item, `${path}.items[${index}]`, refs));
  if (type === 'figure') clean.figure = known(figures, value.figure, `${path}.figure`);
  if (type === 'table') {
    clean.caption = string(value.caption, `${path}.caption`, 400, 1);
    clean.columns = list(value.columns, `${path}.columns`, 16, 1).map((item, index) => string(item, `${path}.columns[${index}]`, 120));
    clean.rows = list(value.rows, `${path}.rows`, 80, 1).map((row, r) => {
      const at = `${path}.rows[${r}]`;
      return list(row, at, clean.columns.length, clean.columns.length).map((item, c) => ({
        content: rich(object(item, `${at}[${c}]`).content, `${at}[${c}].content`, refs), evidence: evidenceList(item.evidence, `${at}[${c}].evidence`, refs),
      }));
    });
  }
  if (type === 'chart') {
    clean.caption = string(value.caption, `${path}.caption`, 400, 1);
    clean.unit = string(value.unit, `${path}.unit`, 40);
    clean.bars = list(value.bars, `${path}.bars`, 40, 1).map((bar, index) => {
      const at = `${path}.bars[${index}]`;
      if (!Number.isFinite(object(bar, at).value) || bar.value < 0) fail(`${at}.value`, 'must be zero or more.');
      return { label: string(bar.label, `${at}.label`, 120, 1), value: bar.value, evidence: evidenceList(bar.evidence, `${at}.evidence`, refs) };
    });
  }
  if (blockText(clean).length > MAGAZINE_LIMITS.blockText) fail(path, `is longer than ${MAGAZINE_LIMITS.blockText} characters.`);
  return clean;
}

function entries(value, path, max, read) {
  const items = Object.entries(object(value, path));
  if (items.length > max) fail(path, `has more than ${max} items.`);
  return Object.fromEntries(items.map(([key, item]) => (KEY.test(key) ? [key, read(object(item, `${path}.${key}`), `${path}.${key}`)] : fail(`${path}.${key}`, 'is not a valid key.'))));
}
function reference(value, path) {
  const status = oneOf(value.status, `${path}.status`, STATUSES);
  const dates = Object.fromEntries(DATE_KINDS.map((kind) => [kind, day(object(value.dates, `${path}.dates`)[kind], `${path}.dates.${kind}`)]));
  if (DATE_KINDS.includes(status) && !dates[status]) fail(`${path}.dates.${status}`, 'is needed for this status.');
  return {
    title: string(value.title, `${path}.title`, 600, 1),
    authors: list(value.authors, `${path}.authors`, 1000).map((name, index) => string(name, `${path}.authors[${index}]`, 300, 1)),
    names: list(value.names, `${path}.names`, 20).map((name, index) => (/\p{L}/u.test(string(name, `${path}.names[${index}]`, 80, 1)) ? name : fail(`${path}.names[${index}]`, 'must contain a letter.'))),
    doi: string(value.doi, `${path}.doi`, 300), arxiv: string(value.arxiv, `${path}.arxiv`, 40), arxivVersion: string(value.arxivVersion, `${path}.arxivVersion`, 8),
    url: link(value.url, `${path}.url`), venue: string(value.venue, `${path}.venue`, 400), sourceType: oneOf(value.sourceType, `${path}.sourceType`, SOURCE_TYPES),
    dates, late: boolean(value.late, `${path}.late`), status, basis: oneOf(value.basis, `${path}.basis`, ['fulltext', 'abstract', 'metadata']),
    sourceUrl: link(value.sourceUrl, `${path}.sourceUrl`, true), pdfSha256: sha(value.pdfSha256, `${path}.pdfSha256`, true),
  };
}
function figure(value, path, refs) {
  const license = oneOf(value.license, `${path}.license`, LICENSES);
  const permission = string(value.permission, `${path}.permission`, 600);
  if (license === 'permission' && !permission.trim()) fail(`${path}.permission`, 'must say who allowed it.');
  return {
    ref: known(refs, value.ref, `${path}.ref`), label: string(value.label, `${path}.label`, 80, 1), caption: string(value.caption, `${path}.caption`, 1500),
    page: integer(value.page, `${path}.page`, 1, 5000), license, licenseUrl: link(value.licenseUrl, `${path}.licenseUrl`, license === 'permission'), permission,
    cropped: boolean(value.cropped, `${path}.cropped`), sha256: sha(value.sha256, `${path}.sha256`),
    width: integer(value.width, `${path}.width`, 1, 20_000), height: integer(value.height, `${path}.height`, 1, 20_000), withdrawn: boolean(value.withdrawn, `${path}.withdrawn`),
  };
}

export function validateIssue(value) {
  object(value, 'issue');
  if (value.version !== 1) fail('version', 'must be 1.');
  const window = issueWindow(value.id);
  if (value.window?.from !== window.from || value.window?.to !== window.to) fail('window', `must be ${window.from} to ${window.to}.`);
  oneOf(value.language, 'language', ['en']);
  const refs = entries(value.refs, 'refs', MAGAZINE_LIMITS.refs, reference);
  const figures = entries(value.figures, 'figures', MAGAZINE_LIMITS.figures, (item, path) => figure(item, path, refs));
  const ids = new Set(), sectionIds = new Set();
  const sections = list(value.sections, 'sections', 60, 1).map((item, index) => {
    const path = `sections[${index}]`;
    const id = nodeId(object(item, path).id, `${path}.id`);
    if (sectionIds.has(id)) fail(`${path}.id`, 'is used twice.');
    sectionIds.add(id);
    const kind = oneOf(item.kind, `${path}.kind`, SECTION_KINDS);
    const topicId = item.topicId === '' && !TOPIC_KINDS.includes(kind) ? '' : nodeId(item.topicId, `${path}.topicId`);
    return { id, kind, topicId, title: string(item.title, `${path}.title`, 300, 1), standfirst: string(item.standfirst, `${path}.standfirst`, 600),
      blocks: list(item.blocks, `${path}.blocks`, MAGAZINE_LIMITS.blocks, 1).map((entry, n) => block(entry, `${path}.blocks[${n}]`, { refs, figures, ids })) };
  });
  if (ids.size > MAGAZINE_LIMITS.blocks) fail('sections', `hold more than ${MAGAZINE_LIMITS.blocks} blocks.`);
  const features = new Set(sections.filter((item) => item.kind === 'feature').map((item) => item.topicId));
  for (const { topicId } of sections) if (topicId && !features.has(topicId)) fail('sections', `the topic ${topicId} has no feature.`);
  const cover = object(value.cover, 'cover');
  if (!features.has(cover.topicId)) fail('cover.topicId', 'must be a topic with a feature.');
  return {
    version: 1, id: value.id, revision: integer(value.revision, 'revision', 0, 10_000), language: 'en', coverDate: day(string(value.coverDate, 'coverDate', 10, 10), 'coverDate'),
    window, cutoffAt: instant(value.cutoffAt, 'cutoffAt'), publishedAt: instant(value.publishedAt, 'publishedAt', true), approvedBy: string(value.approvedBy, 'approvedBy', 120),
    corrections: list(value.corrections, 'corrections', 500).map((item, index) => ({ revision: integer(object(item, `corrections[${index}]`).revision, `corrections[${index}].revision`, 1, 10_000), at: instant(item.at, `corrections[${index}].at`), note: string(item.note, `corrections[${index}].note`, 1000, 1) })),
    cover: { topicId: cover.topicId, title: string(cover.title, 'cover.title', 300, 1), claim: string(cover.claim, 'cover.claim', 400, 1), lines: list(cover.lines, 'cover.lines', 8).map((item, index) => string(item, `cover.lines[${index}]`, 200, 1)) },
    sections, refs, figures,
  };
}

export function validateIndex(value) {
  object(value, 'index');
  if (value.version !== 1) fail('version', 'must be 1.');
  issueWindow(value.id);
  const count = (item, path) => integer(item, path, 0, 1_000_000);
  const sources = list(value.sources, 'sources', 60, 1).map((item, index) => {
    const path = `sources[${index}]`;
    return { name: string(object(item, path).name, `${path}.name`, 120, 1), status: oneOf(item.status, `${path}.status`, ['complete', 'partial', 'failed', 'not-queried']),
      found: count(item.found, `${path}.found`), duplicates: count(item.duplicates, `${path}.duplicates`), excluded: count(item.excluded, `${path}.excluded`), note: string(item.note, `${path}.note`, 600) };
  });
  const papers = list(value.papers, 'papers', MAGAZINE_LIMITS.indexPapers).map((item, index) => {
    const path = `papers[${index}]`;
    return { title: string(object(item, path).title, `${path}.title`, 600, 1), authors: list(item.authors, `${path}.authors`, 1000).map((name, n) => string(name, `${path}.authors[${n}]`, 300)),
      url: link(item.url, `${path}.url`), topicId: nodeId(item.topicId, `${path}.topicId`), sourceType: oneOf(item.sourceType, `${path}.sourceType`, SOURCE_TYPES), venue: string(item.venue, `${path}.venue`, 400),
      date: day(item.date, `${path}.date`), dateKind: oneOf(item.dateKind, `${path}.dateKind`, DATE_KINDS), peerReview: oneOf(item.peerReview, `${path}.peerReview`, ['yes', 'unverified']), retracted: boolean(item.retracted, `${path}.retracted`) };
  });
  const expected = sources.reduce((total, item) => total + item.found - item.duplicates - item.excluded, 0);
  if (expected !== papers.length) fail('papers', `has ${papers.length} papers, but the sources account for ${expected}.`);
  return { version: 1, id: value.id, sources, papers };
}
