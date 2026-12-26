import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { bibliographyRecord, PAPER_ID } from './discovery.mjs';

export const PROJECT_STATUSES = ['candidate', 'needs-full-text', 'included', 'excluded'];
export const PROJECT_SOURCES = ['library', 'weekly', 'online', 'project', 'arxiv'];
const clean = (value, max = 400) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const uuid = () => crypto.randomUUID();
const emptySnapshot = () => ({ version: 1, projects: [] });
const now = () => new Date().toISOString();
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' && PAPER_ID.test(id);

export function requireProject(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status, code: 'PROJECT_ERROR' });
}

export function projectScope(raw = {}) {
  requireProject(object(raw), 'Research scope must be an object.');
  const scope = {};
  for (const key of ['fromYear', 'toYear']) {
    if (!Object.hasOwn(raw, key)) continue;
    const year = raw[key] === null || raw[key] === '' ? null : Number(raw[key]);
    requireProject(year === null || Number.isInteger(year) && year >= 1000 && year <= 3000, 'Enter a valid year.');
    scope[key] = year;
  }
  if (scope.fromYear && scope.toYear) requireProject(scope.fromYear <= scope.toYear, 'Start year must precede end year.');
  for (const key of ['population', 'methods', 'exclusions']) if (Object.hasOwn(raw, key)) scope[key] = clean(raw[key], 1000);
  return scope;
}

export function projectTopic(project, id) {
  const topic = project.topics.find(topic => topic.id === id);
  requireProject(topic, 'Research topic not found.', 404);
  return topic;
}

export function topicPath(project, id) {
  const byId = new Map(project.topics.map(topic => [topic.id, topic]));
  const direct = byId.get(id);
  requireProject(direct, 'Research topic not found.', 404);
  const path = [], seen = new Set();
  for (let topic = direct; topic; topic = byId.get(topic.parentId)) {
    requireProject(!seen.has(topic.id), 'A topic cannot be moved beneath itself.');
    if (topic.parentId) requireProject(byId.has(topic.parentId), 'The parent topic does not exist.');
    seen.add(topic.id);
    path.push(topic);
  }
  return path.reverse();
}

export function topicScope(project, id, override) {
  const inherited = Object.assign({}, ...topicPath(project, id).map(topic => topic.scope), projectScope(override));
  return projectScope(inherited);
}

export function relatedTopicIds(project, topicId, descendants) {
  projectTopic(project, topicId);
  const found = new Set([topicId]);
  if (!descendants) return found;
  const byParent = new Map();
  for (const item of project.topics) {
    const children = byParent.get(item.parentId) ?? [];
    children.push(item.id);
    byParent.set(item.parentId, children);
  }
  for (const id of found) for (const child of byParent.get(id) ?? []) found.add(child);
  return found;
}

function topicInput(raw, previous = {}) {
  requireProject(object(raw), 'Send the topic information.');
  const title = clean(raw.title ?? previous.title, 200);
  requireProject(title, 'Enter a topic title.');
  const scope = raw.scope === undefined ? previous.scope ?? {} : projectScope(raw.scope);
  const question = clean(raw.question ?? previous.question, 2000);
  const query = clean(raw.query ?? previous.query, 400);
  const visibility = raw.visibility === undefined ? previous.visibility ?? 'private' : raw.visibility;
  requireProject(visibility === 'public' || visibility === 'private', 'Choose Public or Private for this topic.');
  const weekly = raw.weeklyTopicIds ?? previous.weeklyTopicIds ?? [];
  requireProject(Array.isArray(weekly) && weekly.length <= 20 && weekly.every(id => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)), 'Choose valid weekly topics.');
  return { title, question, scope, query, visibility, weeklyTopicIds: [...new Set(weekly)] };
}

function projectRecord(raw, source) {
  const record = bibliographyRecord(raw, source);
  record.title = clean(record.title, 2000);
  requireProject(record.title, 'Enter a paper title.');
  record.authors = clean(record.authors, 8000);
  record.abstract = clean(record.abstract, 64_000);
  if (source === 'library') delete record.id;
  return record;
}

function assignmentInput(raw, previous = {}) {
  const status = raw.status ?? previous.status ?? 'candidate';
  requireProject(PROJECT_STATUSES.includes(status), 'Choose a paper status.');
  const track = raw.track ?? previous.track ?? '';
  requireProject(['', 'main', 'workshop', 'short', 'findings', 'demo'].includes(track), 'Choose a publication track.');
  const comparison = raw.comparison ?? previous.comparison ?? {};
  requireProject(object(comparison), 'Enter comparison fields as an object.');
  return {
    status,
    reason: clean(raw.reason ?? previous.reason, 3000),
    milestone: typeof raw.milestone === 'boolean' ? raw.milestone : previous.milestone === true,
    labels: Object.hasOwn(raw, 'labels') ? projectLabels(raw.labels) : previous.labels ?? [],
    track,
    comparison: Object.fromEntries(['methods', 'datasets', 'results', 'limitations'].map(key => [key, clean(comparison[key], 3000)])),
  };
}

export function projectLabels(raw) {
  requireProject(Array.isArray(raw) && raw.length <= 30, 'Supply up to 30 classification labels.');
  const labels = raw.map(entry => {
    requireProject(object(entry) && ['method', 'task', 'dataset', 'role', 'custom'].includes(entry.kind) && clean(entry.name, 100), 'A label needs a name and a classification type.');
    return { kind: entry.kind, name: clean(entry.name, 100) };
  });
  return labels.filter((label, index) => labels.findIndex(other => other.kind === label.kind && other.name.toLocaleLowerCase() === label.name.toLocaleLowerCase()) === index);
}

function recordKeys(candidate) {
  const doi = candidate.record.doi?.toLowerCase();
  const arxiv = candidate.record.arxiv?.toLowerCase();
  return [
    candidate.libraryId && `library:${candidate.libraryId}`,
    doi && `doi:${doi}`,
    arxiv && (!doi || doi.startsWith('10.48550/arxiv.')) && `arxiv:${arxiv}`,
    !doi && !arxiv && candidate.record.openAlexId && `openAlex:${candidate.record.openAlexId}`,
  ].filter(Boolean);
}

function snapshotCheck(raw, ownerIds) {
  requireProject(raw?.version === 1 && Array.isArray(raw.projects), 'Invalid project backup.');
  const ids = new Set(), owners = ownerIds ? new Set(ownerIds) : null;
  for (const project of raw.projects) {
    requireProject(object(project) && validId(project.id) && !ids.has(project.id) && (!owners || owners.has(project.ownerId)), 'Invalid project ID or owner.');
    ids.add(project.id);
    requireProject(Array.isArray(project.topics) && Array.isArray(project.papers) && Array.isArray(project.runs), 'Incomplete project backup.');
    const topics = new Set();
    for (const topic of project.topics) {
      requireProject(validId(topic.id) && !topics.has(topic.id), 'Duplicate or invalid topic.');
      topicInput(topic);
      topics.add(topic.id);
    }
    requireProject(topics.has(project.rootId) && project.topics.find(topic => topic.id === project.rootId).parentId === null, 'Invalid project root.');
    for (const topic of project.topics) requireProject(topicPath(project, topic.id)[0].id === project.rootId, 'Invalid topic hierarchy.');
    const papers = new Set();
    for (const entry of project.papers) {
      requireProject(validId(entry.id) && !papers.has(entry.id) && (!entry.libraryId || validId(entry.libraryId))
        && object(entry.record) && Array.isArray(entry.observations) && Array.isArray(entry.assignments), 'Invalid project paper.');
      papers.add(entry.id);
      projectRecord(entry.record, entry.record.source);
      if (entry.verifiedWork) {
        const proof = entry.verifiedWork;
        requireProject(/^W\d{1,18}$/.test(proof.id) && Array.isArray(proof.dois) && Array.isArray(proof.preprints)
          && [...proof.dois, ...proof.preprints].every(value => typeof value === 'string'), 'Invalid publication version link.');
      }
      requireProject(Array.isArray(entry.authorReviews ?? [])
        && (entry.authorReviews ?? []).every(item => Number.isInteger(item.position) && item.position > 0 && typeof item.original === 'string'
          && (item.match === null || item.match && ['OpenAlex', 'crossref', 'dblp'].includes(item.match.source)
            && typeof item.match.name === 'string' && typeof item.match.key === 'string')), 'Invalid author review.');
      const assignments = new Set();
      for (const assignment of entry.assignments) {
        requireProject(topics.has(assignment.topicId) && !assignments.has(assignment.topicId), 'Invalid topic assignment.');
        assignments.add(assignment.topicId);
        assignmentInput(assignment);
      }
    }
    const evidence = new Set();
    requireProject(Array.isArray(project.evidence ?? []) && Array.isArray(project.outlines ?? []), 'Invalid project notes.');
    for (const item of project.evidence ?? []) {
      requireProject(validId(item.id) && !evidence.has(item.id) && topics.has(item.topicId) && papers.has(item.projectPaperId)
        && validId(item.libraryId) && validId(item.annotationId) && typeof item.quote === 'string' && item.quote.length <= 4000
        && Number.isInteger(item.page) && item.page > 0 && item.page <= 10_000, 'Invalid project evidence.');
      evidence.add(item.id);
    }
    for (const outline of project.outlines ?? []) {
      requireProject(topics.has(outline.topicId) && Array.isArray(outline.blocks)
        && outline.blocks.every(block => validId(block.id) && typeof block.text === 'string'
          && Array.isArray(block.evidenceIds) && block.evidenceIds.every(id => evidence.has(id))), 'Invalid project outline.');
    }
    const timelines = project.surveyTimelines ?? [];
    requireProject(Array.isArray(timelines) && timelines.every(timeline => topics.has(timeline.topicId)
      && Array.isArray(timeline.points) && timeline.points.length <= 80 && timeline.points.every(point =>
        typeof point.id === 'string' && Number.isInteger(point.year) && typeof point.title === 'string' && typeof point.description === 'string'
        && Array.isArray(point.citations) && point.citations.length > 0 && point.citations.every(citation =>
          typeof citation.quote === 'string' && citation.quote.length <= 280 && typeof citation.title === 'string' && typeof citation.url === 'string'))),
    'Invalid survey timeline.');
    const runs = new Set();
    for (const run of project.runs) {
      requireProject(validId(run.id) && topics.has(run.topicId) && !runs.has(run.id)
        && typeof run.q === 'string' && Array.isArray(run.sources) && run.sources.every(source => PROJECT_SOURCES.includes(source))
        && Array.isArray(run.coverage), 'Invalid project search run.');
      runs.add(run.id);
      projectScope(run.scope);
    }
  }
  const agentDrafts = raw.agentDrafts ?? [];
  requireProject(Array.isArray(agentDrafts) && agentDrafts.every(item => validId(item.id) && typeof item.accountId === 'string'
    && (!owners || owners.has(item.accountId)) && Number.isSafeInteger(item.createdAt)
    && Array.isArray(item.captured?.rows) && ['new-project', 'branches', 'labels', 'timeline'].includes(item.captured.mode)
    && (item.captured.mode === 'timeline' ? Array.isArray(item.draft?.milestones)
      : ['branches', 'candidates', 'labels'].every(field => Array.isArray(item.draft?.[field])))), 'Invalid Project Agent drafts.');
  return structuredClone(raw);
}

export class Projects {
  constructor(file, { ownerExists = () => true } = {}) {
    this.file = file;
    this.ownerExists = ownerExists;
    this.data = emptySnapshot();
    this.queue = Promise.resolve();
  }

  async initialize() {
    try { this.data = snapshotCheck(JSON.parse(await fs.readFile(this.file, 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  snapshot() { return structuredClone(this.data); }
  prepareRestore(input, ownerIds) { return snapshotCheck(input ?? emptySnapshot(), ownerIds); }

  async persist(snapshot) {
    const temporary = `${this.file}.${uuid()}.tmp`;
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    try {
      await fs.writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
      await fs.rename(temporary, this.file);
    } finally { await fs.rm(temporary, { force: true }); }
  }

  mutate(change) {
    const task = this.queue.then(async () => {
      const draft = this.snapshot();
      const response = change(draft);
      await this.persist(draft);
      this.data = draft;
      return structuredClone(response);
    });
    this.queue = task.catch(() => {});
    return task;
  }

  replaceSnapshot(snapshot) {
    return this.mutate(draft => { Object.assign(draft, structuredClone(snapshot), { agentDrafts: structuredClone(snapshot.agentDrafts ?? []) }); });
  }

  async saveAgentDraft(job) {
    return this.mutate(draft => {
      const ownerDrafts = (draft.agentDrafts ?? []).filter(item => item.accountId === job.accountId);
      draft.agentDrafts = (draft.agentDrafts ?? []).filter(item => item.accountId !== job.accountId);
      draft.agentDrafts.push(...ownerDrafts.slice(-19), job);
    });
  }

  resolveAgentDraft(draft, owner, id) {
    const index = draft.agentDrafts?.findIndex(item => item.id === id && item.accountId === owner) ?? -1;
    requireProject(index >= 0, 'This proposal was already resolved.', 409);
    draft.agentDrafts.splice(index, 1);
  }

  get(ownerId, id, from = this.data) {
    const project = from.projects.find(project => project.ownerId === ownerId && project.id === id);
    requireProject(project, 'Project not found.', 404);
    return project;
  }

  list(ownerId) {
    return this.data.projects.filter(project => project.ownerId === ownerId).map(project => this.summary(project));
  }

  browseTopics(accountId) {
    const groups = { public: [], private: [] };
    for (const project of this.data.projects) {
      if (!this.ownerExists(project.ownerId)) continue;
      const byId = new Map(project.topics.map(topic => [topic.id, topic]));
      const surveys = new Set((project.surveyTimelines ?? []).filter(item => item.points.length).map(item => item.topicId));
      for (const topic of project.topics) {
        const visibility = topic.visibility ?? 'private';
        if (visibility === 'private' && project.ownerId !== accountId) continue;
        const parent = byId.get(topic.parentId);
        groups[visibility].push({ ...(surveys.has(topic.id) ? { hasSurvey: true } : {}), projectId: project.id, id: topic.id, title: topic.title, question: topic.question,
          parentId: parent && (parent.visibility ?? 'private') === visibility ? parent.id : null });
      }
    }
    return groups;
  }

  readTopic(accountId, projectId, topicId) {
    const project = this.data.projects.find(item => item.id === projectId);
    requireProject(project && this.ownerExists(project.ownerId), 'Research topic not found.', 404);
    if (project.ownerId === accountId) return { project, canEdit: true };
    const published = new Map(project.topics.filter(topic => topic.visibility === 'public').map(topic => [topic.id, topic]));
    let root = published.get(topicId || project.rootId);
    requireProject(root, 'Research topic not found.', 404);
    while (published.has(root.parentId)) root = published.get(root.parentId);
    const tree = { rootId: root.id, topics: [...published.values()].map(({ id, parentId, title, question, scope }) => ({
      id, parentId: id === root.id ? null : parentId, title, question, visibility: 'public',
      scope: Object.fromEntries(['fromYear', 'toYear'].filter(key => scope?.[key]).map(key => [key, scope[key]])),
    })) };
    const visible = relatedTopicIds(tree, tree.rootId, true);
    tree.topics = tree.topics.filter(topic => visible.has(topic.id));
    const papers = project.papers.flatMap(entry => {
      const assignments = entry.assignments.filter(item => visible.has(item.topicId))
        .map(({ topicId, status, milestone, labels, track }) => ({ topicId, status, milestone, labels, track }));
      return assignments.length ? [{ id: entry.id, libraryId: entry.libraryId, record: entry.record, assignments,
        observations: entry.observations.filter(item => item.source === 'weekly'), citationMetrics: entry.citationMetrics,
        verifiedWork: entry.verifiedWork }] : [];
    });
    return { project: { ...tree, id: project.id, papers, runs: [], surveyTimelines: project.surveyTimelines }, canEdit: false };
  }

  summary(project) {
    return { id: project.id, rootId: project.rootId, title: projectTopic(project, project.rootId).title,
      topicCount: project.topics.length, paperCount: project.papers.length, updatedAt: project.updatedAt };
  }

  describe(project) {
    return { ...this.summary(project), topics: structuredClone(project.topics) };
  }

  create(ownerId, raw, populate, { starterAreaId } = {}) {
    const root = { ...topicInput(raw), id: uuid(), parentId: null };
    return this.mutate(draft => {
      const existing = starterAreaId && draft.projects.find(item => item.ownerId === ownerId && item.starterAreaId === starterAreaId);
      if (existing) return this.describe(existing);
      const identifier = uuid();
      const project = { id: identifier, ownerId, rootId: root.id, topics: [root], papers: [], runs: [], updatedAt: now() };
      if (starterAreaId) project.starterAreaId = starterAreaId;
      if (populate) populate(project, root.id, draft);
      draft.projects.push(project);
      return this.describe(project);
    });
  }

  update(ownerId, id, operation) {
    return this.mutate(draft => {
      const project = this.get(ownerId, id, draft);
      const result = operation(project, draft);
      project.updatedAt = new Date(Math.max(Date.now(), Date.parse(project.updatedAt) + 1)).toISOString();
      return result;
    });
  }

  addTopic(ownerId, id, raw) {
    return this.update(ownerId, id, project => this.insertTopic(project, raw.parentId ?? project.rootId, raw));
  }

  insertTopic(project, parentId, input) {
    const parent = projectTopic(project, parentId);
    const topic = { ...topicInput(input), parentId: parent.id, id: uuid() };
    project.topics.push(topic);
    topicScope(project, topic.id);
    return topic;
  }

  updateTopic(ownerId, id, topicId, raw) {
    return this.update(ownerId, id, project => {
      const topic = projectTopic(project, topicId);
      const fields = topicInput(raw, topic);
      if (Object.hasOwn(raw, 'parentId')) {
        requireProject(topic.id !== project.rootId, 'The root topic cannot be moved.');
        const parent = projectTopic(project, raw.parentId);
        topic.parentId = parent.id;
      }
      Object.assign(topic, fields);
      topicPath(project, topicId);
      for (const descendant of relatedTopicIds(project, topicId, true)) topicScope(project, descendant);
      return topic;
    });
  }

  assignPapers(project, topicId, candidates) {
    requireProject(Array.isArray(candidates) && candidates.length >= 1 && candidates.length <= 100, 'Choose between 1 and 100 papers.');
    projectTopic(project, topicId);
    const known = new Map();
    for (const item of project.papers) for (const key of recordKeys(item)) known.set(key, item);
    return candidates.map(candidate => {
      const record = projectRecord(candidate.record, candidate.source);
      const keys = recordKeys({ libraryId: candidate.libraryId, record });
      const matches = new Set(keys.map(key => known.get(key)).filter(Boolean));
      requireProject(matches.size <= 1, 'Some identifiers match different papers. Review their versions before merging.', 409);
      let paper = candidate.projectPaperId ? project.papers.find(item => item.id === candidate.projectPaperId) : [...matches][0];
      if (!paper) {
        paper = { id: uuid(), libraryId: candidate.libraryId ?? null, record, observations: [], assignments: [] };
        project.papers.push(paper);
      }
      if (!paper.libraryId && candidate.libraryId) paper.libraryId = candidate.libraryId;
      for (const field of Object.keys(record)) if (!paper.record[field] && record[field]) paper.record[field] = record[field];
      const seen = new Set(paper.observations.map(item => JSON.stringify(item)));
      for (const observation of candidate.observations ?? []) {
        const key = JSON.stringify(observation);
        if (seen.has(key)) continue;
        seen.add(key);
        paper.observations.push(observation);
      }
      for (const key of recordKeys(paper)) known.set(key, paper);
      if (!paper.assignments.some(item => item.topicId === topicId)) paper.assignments.push({ topicId, ...assignmentInput({}) });
      return { id: paper.id, libraryId: paper.libraryId };
    });
  }

  addPapers(ownerId, projectId, topicId, candidates) {
    return this.update(ownerId, projectId, project => this.assignPapers(project, topicId, candidates));
  }

  updateAssignment(ownerId, id, topicId, paperId, changes) {
    return this.update(ownerId, id, project => {
      projectTopic(project, topicId);
      const assignment = project.papers.find(paper => paper.id === paperId)?.assignments.find(item => item.topicId === topicId);
      requireProject(assignment, 'This paper is not assigned to this topic.', 404);
      Object.assign(assignment, assignmentInput(changes, assignment));
      return assignment;
    });
  }

  saveRun(ownerId, id, topicId, fields) {
    return this.update(ownerId, id, project => this.insertRun(project, topicId, fields));
  }

  insertRun(project, topicId, fields) {
    projectTopic(project, topicId);
    const run = { searchedAt: now(), ...fields, topicId, id: uuid() };
    project.runs.push(run);
    return run;
  }

  extendRun(ownerId, id, previous, fields) {
    return this.update(ownerId, id, project => {
      const run = project.runs.find(item => item.id === previous.id && item.topicId === previous.topicId);
      requireProject(run, 'Search run not found.', 404);
      requireProject(run.onlineCursor === previous.onlineCursor, 'The next search page was already loaded. Reopen the search.', 409);
      Object.assign(run, fields);
      return run;
    });
  }

  async dropAccount(ownerId) {
    await this.mutate(draft => {
      draft.projects = draft.projects.filter(item => item.ownerId !== ownerId);
      if (draft.agentDrafts) draft.agentDrafts = draft.agentDrafts.filter(item => item.accountId !== ownerId);
    });
  }
}
