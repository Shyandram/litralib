import { weeklySource } from './weekly-intake.mjs';
import { weeklyRecord } from './project-search.mjs';
import { requireProject } from './project-store.mjs';

const PREVIEW_LIMIT = 12;
const RECENT_WEEKS = 4;
const words = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\p{Pd}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
const starterQuestions = {
  restoration: {
    Denoising: [{ id: 'real-noise', title: 'Denoising real photographs', question: 'How well do denoisers generalize to real camera noise?', terms: ['real noise', 'camera noise', 'real-world denoising'] }],
    'Super-resolution': [{ id: 'unknown-degradation', title: 'Unknown image degradations', question: 'How do super-resolution methods handle unknown degradations?', terms: ['blind super-resolution', 'unknown degradation'] }],
  },
  enhancement: {
    'Low-light': [{ id: 'low-light-noise', title: 'Noise in low-light enhancement', question: 'How do low-light methods preserve detail while suppressing noise?', terms: ['denoising', 'noise suppression', 'shot noise'] }],
  },
  generation: {
    'Text-to-image': [{ id: 'compositional-prompts', title: 'Compositional text prompts', question: 'How well do image generators follow prompts with multiple objects and relationships?', terms: ['compositional generation', 'attribute binding', 'compositional prompts'] }],
  },
};

export function areaOutline({ id, name, subtasks, categories }) {
  return { id, name, subtopics: subtasks, group: categories.includes('cs.CV') ? 'Computer vision' : 'Other fields',
    branches: subtasks.map(title => ({ title, questions: (starterQuestions[id]?.[title] ?? []).map(({ id, title, question }) => ({ id, title, question })) })) };
}

export function areaQuestion(area, subtopic, id) {
  if (!id) return null;
  const question = area.subtasks.includes(subtopic) && starterQuestions[area.id]?.[subtopic]?.find(item => item.id === id);
  requireProject(question, 'Research question not found.', 404);
  return question;
}

const matchesQuestion = (paper, question) => {
  const text = words([paper.title, paper.abstract, paper.summary].filter(Boolean).join(' '));
  return question.terms.some(term => text.includes(words(term)));
};

export function libraryAreaPapers(library, area, subtopic = '', question = null) {
  const phrases = area.include.map(words);
  const children = area.subtasks.map(title => ({ title, phrase: words(title) }));
  const all = [];
  for (const paper of library) {
    const text = [paper.title, paper.abstract, ...(paper.folders ?? [])].map(words);
    const matched = text.some(field => phrases.some(phrase => phrase && field.includes(phrase)));
    const matchingSubtopics = children.filter(child => text.some(field => field.includes(child.phrase)));
    if (!matched && !matchingSubtopics.length || subtopic && !matchingSubtopics.some(child => child.title === subtopic)) continue;
    if (question && !matchesQuestion(paper, question)) continue;
    all.push({ paper, subtopic: subtopic || matchingSubtopics[0]?.title || '' });
  }
  all.sort((a, b) => String(b.paper.year ?? '').localeCompare(String(a.paper.year ?? '')) || a.paper.title.localeCompare(b.paper.title));
  return { total: all.length, records: all.slice(0, PREVIEW_LIMIT) };
}

// Historical issues may predate the separate intake archive. Use their saved matches as provenance.
export async function recentAreaPapers(weekly, area, subtopic = '', question = null) {
  requireProject(!subtopic || area.subtasks.includes(subtopic), 'Research subtopic not found.', 404);
  const [collections, digests] = await Promise.all([weekly.collectionWeeks(), weekly.weeks()]);
  const weeks = [...new Set([...collections, ...digests])].sort().reverse().slice(0, RECENT_WEEKS);
  const known = new Map();
  for (const week of weeks) {
    const [archive, digest] = await Promise.all([weekly.intake.read(week), weekly.issue(week)]);
    const rows = new Map();
    for (const paper of archive?.papers ?? []) {
      if (!paper.matches.some(match => match.topicId === area.id)) continue;
      const source = weeklySource(paper);
      if (source?.published && source.title) rows.set(source.arxiv, { paper: { ...source, matches: paper.matches }, subtopic: '' });
    }
    for (const paper of digest?.papers ?? []) {
      const saved = rows.get(paper.arxiv);
      if (!saved && !paper.matched?.includes(area.id)) continue;
      const source = saved?.paper ?? weeklySource(paper);
      if (!source?.published || !source.title) continue;
      const classified = paper.sorted && paper.topic === area.id && area.subtasks.includes(paper.subtask) ? paper.subtask : '';
      rows.set(source.arxiv, {
        paper: saved ? source : { ...source, matches: [{ topicId: area.id }] }, subtopic: classified,
      });
    }
    for (const [id, row] of rows) {
      if (known.has(id) || subtopic && row.subtopic !== subtopic || question && !matchesQuestion(row.paper, question)) continue;
      known.set(id, { ...row, week });
    }
  }
  const all = [...known.values()].sort((a, b) => b.paper.published.localeCompare(a.paper.published));
  return { weeks, total: all.length, records: all.slice(0, PREVIEW_LIMIT) };
}

export function presentArea(area, library, weekly) {
  return {
    ...areaOutline(area),
    library: {
      total: library.total,
      papers: library.records.map(({ paper, subtopic }) => ({ id: paper.id, title: paper.title, year: paper.year, subtopic })),
    },
    weekly: {
      weeks: weekly.weeks, total: weekly.total,
      papers: weekly.records.map(({ paper, week, subtopic }) => ({ title: paper.title, url: paper.url, week, subtopic })),
    },
  };
}

export function createAreaProject(projects, owner, area, library, weekly) {
  return projects.create(owner, { title: area.name, query: area.include[0] ?? area.name }, (project, rootId) => {
    const subtopics = new Map(area.subtasks.map(title =>
      [title, projects.insertTopic(project, rootId, { title, query: title }).id]));
    const narrower = new Map();
    for (const [title, parent] of subtopics) narrower.set(title, (starterQuestions[area.id]?.[title] ?? []).map(question => ({
      question, id: projects.insertTopic(project, parent, { title: question.title, question: question.question, query: question.terms[0] }).id,
    })));
    const destination = (paper, subtopic) => narrower.get(subtopic)?.find(item => matchesQuestion(paper, item.question))?.id ?? subtopics.get(subtopic) ?? rootId;
    for (const { paper, subtopic } of library.records) {
      projects.assignPapers(project, destination(paper, subtopic), [{ source: 'library', record: paper, libraryId: paper.id,
        observations: [{ source: 'library', paperId: paper.id }] }]);
    }
    for (const { paper, week, subtopic } of weekly.records) {
      const record = weeklyRecord(paper, week);
      projects.assignPapers(project, destination(paper, subtopic), [{ source: 'weekly', record, observations: record.observations }]);
    }
  }, { starterAreaId: area.id });
}
