import crypto from 'node:crypto';
import { papersToBibtex } from './bibtex.mjs';
import { projectBibliography } from './project-search.mjs';
import { projectTopic, relatedTopicIds, requireProject } from './project-store.mjs';
import { PAPER_ID } from './discovery.mjs';
import { readerSourceRevision } from './reader-annotations.mjs';

export const EVIDENCE_POSITIONS = ['unresolved', 'supports', 'challenges', 'background'];
export const OUTLINE_KINDS = ['claim', 'counterargument', 'experiment', 'answer', 'next-step'];
const clean = (value, size = 4000) => typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, size) : '';

export function keepProjectHighlight(projects, owner, projectId, topicId, input, identity, research, lookupLibrary) {
  const paper = lookupLibrary(input?.paperId);
  const highlight = paper && research.highlight(paper.id, input?.annotationId, identity);
  requireProject(highlight, 'Choose one of your own highlights from a paper PDF.', 404);
  const annotation = research.highlights(paper, identity).find(item => item.id === input.annotationId);
  const sourceVersion = annotation.sourceRevision || '';
  return projects.update(owner, projectId, project => {
    projectTopic(project, topicId);
    const items = project.evidence ??= [];
    const existing = items.find(item => item.topicId === topicId && item.libraryId === paper.id && item.annotationId === annotation.id);
    if (existing) return existing;
    const [candidate] = projects.assignPapers(project, topicId, [{ source: 'library', record: paper, libraryId: paper.id, observations: [{ source: 'library', paperId: paper.id }] }]);
    const evidence = {
      id: crypto.randomUUID(), topicId, projectPaperId: candidate.id, libraryId: paper.id, annotationId: annotation.id,
      quote: highlight.quote, note: highlight.comment, page: highlight.source.page, position: 'unresolved',
      document: annotation.source, fingerprint: highlight.source.documentFingerprint, sourceVersion, edition: annotation.edition ?? null, createdAt: new Date().toISOString(),
    };
    items.push(evidence);
    return evidence;
  });
}

export function projectEvidence(project, topicId, descendants, lookupLibrary) {
  const scopes = relatedTopicIds(project, topicId, descendants);
  return (project.evidence ?? []).filter(item => scopes.has(item.topicId)).map(item => {
    const { sourceVersion, ...evidence } = item;
    const paper = lookupLibrary(evidence.libraryId);
    const currentVersion = readerSourceRevision(paper, evidence.document);
    const state = !currentVersion ? 'unavailable' : !sourceVersion || !item.edition ? 'unverified' : currentVersion === sourceVersion ? 'current' : 'changed';
    const link = state === 'current' ? `/paper/${paper.id}?${new URLSearchParams({ view: 'paper', page: evidence.page, source: evidence.document, annotation: item.annotationId })}` : '';
    return { ...evidence, title: item.edition?.title || paper?.title || 'Unavailable library paper', state, link };
  });
}

export function editProjectEvidence(project, topicId, id, changes) {
  const item = project.evidence?.find(entry => entry.id === id && entry.topicId === topicId);
  requireProject(item, 'Evidence not found.', 404);
  const position = changes?.position ?? item.position;
  requireProject(EVIDENCE_POSITIONS.includes(position), 'Choose an evidence position.');
  Object.assign(item, { position, note: clean(changes?.note ?? item.note) });
  return item;
}

export function changeProjectOutline(project, topicId, input) {
  const topics = relatedTopicIds(project, topicId, true);
  const previous = new Set(projectOutline(project, topicId).flatMap(item => item.evidenceIds));
  const allowed = new Set((project.evidence ?? []).filter(item => topics.has(item.topicId) || previous.has(item.id)).map(item => item.id));
  requireProject(Array.isArray(input?.blocks) && input.blocks.length <= 100, 'Enter up to 100 outline items.');
  const seen = new Set();
  const blocks = input.blocks.map(item => {
    requireProject(item && OUTLINE_KINDS.includes(item.kind) && clean(item.text), 'Every outline item needs a type and text.');
    requireProject(Array.isArray(item.evidenceIds) && item.evidenceIds.every(id => allowed.has(id)), 'Choose evidence from this topic or a subtopic.');
    const id = item.id && PAPER_ID.test(item.id) ? item.id : crypto.randomUUID();
    requireProject(!seen.has(id), 'Outline items must have distinct IDs.');
    seen.add(id);
    return { id, kind: item.kind, text: clean(item.text), evidenceIds: [...new Set(item.evidenceIds)] };
  });
  const outlines = project.outlines ??= [];
  const existing = outlines.find(entry => entry.topicId === topicId);
  if (existing) existing.blocks = blocks;
  else outlines.push({ topicId, blocks });
  return blocks;
}

export const projectOutline = (project, topicId) => project.outlines?.find(item => item.topicId === topicId)?.blocks ?? [];

const citeKey = paper => `litralib_${paper.id.replaceAll('-', '')}`;
const oneLine = value => clean(value).replace(/\s+/g, ' ');

export function exportProject(project, topicId, params, lookupLibrary) {
  const descendants = params.get('descendants') === '1';
  const scope = relatedTopicIds(project, topicId, descendants);
  const evidence = projectEvidence(project, topicId, descendants, lookupLibrary);
  const selection = params.get('selection') ?? 'cited';
  requireProject(['cited', 'included'].includes(selection), 'Choose cited or included papers.');
  const papers = [], citedKeys = new Map();
  if (selection === 'cited') {
    const ids = new Set();
    for (const item of evidence) {
      if (!item.edition || !['current', 'changed'].includes(item.state)) continue;
      const id = crypto.createHash('sha256').update(`${item.projectPaperId}\n${item.fingerprint}`).digest('hex').slice(0, 32);
      citedKeys.set(item.id, citeKey({ id }));
      if (!ids.has(id)) {
        papers.push({ ...projectBibliography(item.edition), id });
        ids.add(id);
      }
    }
  } else {
    for (const entry of project.papers) {
      const inScope = entry.assignments.some(item => scope.has(item.topicId) && item.status === 'included');
      if (!inScope) continue;
      const library = entry.libraryId && lookupLibrary(entry.libraryId);
      if (entry.libraryId && !library) continue;
      papers.push({ ...projectBibliography(library || entry.record, library ? 'library' : entry.record.source), id: entry.id });
    }
  }
  if (params.get('format') === 'bibtex') return { extension: 'bib', mime: 'application/x-bibtex', body: papersToBibtex(papers, { keyFor: citeKey }) };
  requireProject(!params.has('format') || params.get('format') === 'markdown', 'Choose Markdown or BibTeX.');
  const visibleEvidence = evidence.filter(item => item.state !== 'unavailable');
  const lines = [`# ${oneLine(projectTopic(project, topicId).title)}`];
  for (const id of scope) {
    const topic = projectTopic(project, id);
    lines.push('', `## ${oneLine(topic.title)}`, '', oneLine(topic.question));
    for (const item of projectOutline(project, id)) {
      const evidenceKeys = visibleEvidence.filter(entry => item.evidenceIds.includes(entry.id) && citedKeys.has(entry.id))
        .map(entry => `[@${citedKeys.get(entry.id)}, p. ${entry.page}]`);
      lines.push('', `- **${oneLine(item.kind)}** ${oneLine(item.text)} ${evidenceKeys.join(' ')}`.trimEnd());
    }
    for (const item of visibleEvidence.filter(item => item.topicId === id)) {
      const key = citedKeys.get(item.id);
      const citation = key ? `[@${key}, p. ${item.page}]` : `Page ${item.page}`;
      const state = { changed: ' · Previous PDF', unverified: ' · PDF edition unverified' }[item.state] || '';
      lines.push('', `> ${oneLine(item.quote)}`, '', `${citation} · ${item.position} · PDF ${item.fingerprint}${state}`);
      if (item.note) lines.push('', oneLine(item.note));
    }
  }
  return { extension: 'md', mime: 'text/markdown', body: lines.join('\n') + '\n' };
}
