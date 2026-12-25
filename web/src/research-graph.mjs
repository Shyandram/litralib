import crypto from 'node:crypto';
import { researchTerms } from '../public/paper-similarity.js';

const clean = value => String(value ?? '').normalize('NFKC').trim();
const key = value => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 20);
const priority = { problem: 1.05, method: 1, results: 1.15, limitations: 1.1, contributions: .95, takeaways: .9, abstract: .75, highlights: 1.1 };
export function chunks(text) {
  const sentences = text.match(/[^.!?。！？]+[.!?。！？]*\s*/gu) || [text], result = []; let part = '';
  for (const sentence of sentences) {
    if (part && part.length + sentence.length > 1000) { result.push(part.trim()); part = ''; }
    if (sentence.length > 1400) { if (part) result.push(part.trim()); part = ''; for (let i = 0; i < sentence.length; i += 1000) result.push(sentence.slice(i, i + 1000).trim()); }
    else part += sentence;
  }
  if (part.trim()) result.push(part.trim()); return result;
}

// Inputs are already permission-projected, never raw sessions, conversations or notes.
export function retrieveResearchGraph(contexts, question, { keywordsFor = () => [], seedPaperIds = [], limit = 18, hops = 2 } = {}) {
  const query = [...new Set(researchTerms(question))].slice(0, 80);
  const papers = new Map(contexts.map(paper => [paper.id, paper]));
  const passages = [], concepts = new Map(), paperConcepts = new Map(); let truncated = false;
  for (const paper of contexts) {
    for (const [field, quotes] of Object.entries(paper.fields)) {
      if (!['abstract', 'highlights'].includes(field) && paper.status !== 'current') continue;
      for (const [index, quote] of quotes.entries()) {
        for (const snippet of chunks(quote)) {
          if (passages.length >= 40000) { truncated = true; break; }
          const words = researchTerms(snippet), counts = new Map();
          for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
          passages.push({ paperId: paper.id, field, index, quote, snippet, words: counts, length: words.length, score: 0, match: 'direct', path: [] });
        }
      }
    }
    const ids = [];
    if (paper.status === 'current') for (const label of keywordsFor(paper.id).slice(0, 16)) {
      const name = clean(label).slice(0, 100), id = key(name); if (!id) continue;
      if (!concepts.has(id)) concepts.set(id, { id, label: name, paperIds: new Set(), terms: researchTerms(name) });
      concepts.get(id).paperIds.add(paper.id); ids.push(id);
    }
    paperConcepts.set(paper.id, [...new Set(ids)]);
  }
  const frequency = new Map(), averageLength = passages.reduce((sum, passage) => sum + passage.length, 0) / Math.max(1, passages.length);
  for (const passage of passages) for (const term of query) if (passage.words.has(term)) frequency.set(term, (frequency.get(term) || 0) + 1);
  for (const passage of passages) {
    for (const term of query) {
      const tf = passage.words.get(term) || 0; if (!tf) continue;
      const df = frequency.get(term), idf = Math.log(1 + (passages.length - df + .5) / (df + .5));
      passage.score += idf * (tf * 2.2) / (tf + 1.2 * (.25 + .75 * passage.length / Math.max(1, averageLength)));
    }
    passage.score *= priority[passage.field] ?? 1;
  }
  const direct = passages.filter(passage => passage.score > 0).sort((a, b) => b.score - a.score || a.paperId.localeCompare(b.paperId));
  // No automatic expansion when a question has no direct evidence and no explicit seeds.
  const seeds = [...new Set([...seedPaperIds.filter(id => papers.has(id)), ...direct.map(passage => passage.paperId)])].slice(0, 5);
  const paths = new Map(seeds.map(id => [id, []])), queue = seeds.map(id => ({ id, depth: 0 }));
  for (let cursor = 0; cursor < queue.length && queue.length <= 80; cursor++) {
    const { id, depth } = queue[cursor]; if (depth >= Math.min(2, hops)) continue;
    const usable = (paperConcepts.get(id) || []).map(value => concepts.get(value)).filter(concept => concept.paperIds.size > 1 && concept.paperIds.size <= Math.max(3, contexts.length * .35)).sort((a, b) => a.paperIds.size - b.paperIds.size || a.id.localeCompare(b.id)).slice(0, 8);
    for (const concept of usable) for (const target of [...concept.paperIds].sort()) {
      if (paths.has(target) || queue.length >= 80) continue;
      const path = [...paths.get(id), { concept: concept.label, fromPaperId: id, toPaperId: target }];
      paths.set(target, path); queue.push({ id: target, depth: depth + 1 });
    }
  }
  const maxDirect = direct[0]?.score || 1;
  for (const passage of passages) {
    const path = paths.get(passage.paperId); if (!path?.length) continue;
    const terms = researchTerms(path.at(-1).concept);
    const overlap = terms.filter(term => passage.words.has(term)).length;
    if (!overlap) continue; // A graph path alone never invents passage support.
    const boost = maxDirect * .45 ** path.length * overlap / Math.max(1, terms.length);
    if (boost > passage.score) { passage.score = boost; passage.match = 'graph'; passage.path = path; }
  }
  // Reserve space for meaningful graph expansion without letting one paper fill the brief.
  const ranked = passages.filter(passage => passage.score > 0).sort((a, b) => b.score - a.score || a.paperId.localeCompare(b.paperId) || a.index - b.index);
  const selected = [], perPaper = new Map();
  const add = passage => { if (!passage || selected.some(other => other.paperId === passage.paperId && other.field === passage.field && other.index === passage.index) || (perPaper.get(passage.paperId) || 0) >= 2 || selected.length >= Math.min(24, limit)) return; selected.push(passage); perPaper.set(passage.paperId, (perPaper.get(passage.paperId) || 0) + 1); };
  for (const passage of ranked.slice(0, 3)) add(passage);
  for (const passage of ranked.filter(passage => passage.match === 'graph').slice(0, 4)) add(passage);
  for (const passage of ranked) add(passage);
  const evidence = selected.map((passage, index) => {
    const paper = papers.get(passage.paperId), kind = passage.field === 'abstract' ? 'abstract' : passage.field === 'highlights' ? 'highlight' : 'insight';
    return { id: 'E' + (index + 1), title: paper.title, authors: paper.authors, year: paper.year, snippet: passage.snippet, match: passage.match, path: passage.path, score: Number(passage.score.toFixed(4)),
      evidence: { paperId: paper.id, field: passage.field, index: passage.index, kind, quote: passage.quote, version: paper.versions[passage.field], state: 'current', source: paper.fieldSources?.[passage.field]?.[passage.index] ?? (kind === 'abstract' ? paper.source : paper.insightSource) } };
  });
  const nodes = new Map([['question', { id: 'question', type: 'question', label: question }]]), edges = new Map();
  const addPaper = id => { const paper = papers.get(id); if (paper) nodes.set(id, { id, type: 'paper', label: paper.title, paperId: id }); };
  const edge = (source, target, relation) => edges.set(source + ':' + target, { id: 'link:' + hash(source + ':' + target), source, target, relation });
  for (const item of evidence) {
    addPaper(item.evidence.paperId);
    if (!item.path.length) edge('question', item.evidence.paperId, 'text-match');
    for (const step of item.path) {
      addPaper(step.fromPaperId); addPaper(step.toPaperId);
      const id = 'concept:' + hash(key(step.concept)); nodes.set(id, { id, type: 'concept', label: step.concept });
      if (seeds.includes(step.fromPaperId)) edge('question', step.fromPaperId, 'seed');
      edge(step.fromPaperId, id, 'saved-keyword'); edge(id, step.toPaperId, 'saved-keyword');
    }
    nodes.set(item.id, { id: item.id, type: 'evidence', label: `[${item.id}] ${item.evidence.field}`, evidenceId: item.id, paperId: item.evidence.paperId });
    edge(item.evidence.paperId, item.id, 'source-excerpt');
  }
  return { question, evidence, graph: { nodes: [...nodes.values()], edges: [...edges.values()] },
    meta: { papers: contexts.length, passages: passages.length, currentInsights: contexts.filter(paper => paper.status === 'current').length, graphExpanded: evidence.filter(item => item.match === 'graph').length, truncated, method: 'local-graph-bm25', maxHops: Math.min(2, hops), empty: !evidence.length } };
}
