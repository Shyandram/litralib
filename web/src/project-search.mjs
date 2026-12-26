import { searchLibrary } from '../public/library-search.js';
import { parseAuthorNames } from '../public/author-search.js';
import { bibliographyRecord, discoverPapers, isDiscoveryIdentifier } from './discovery.mjs';
import { PROJECT_SOURCES, relatedTopicIds, requireProject, topicScope } from './project-store.mjs';
import { WEEK_ID } from './weekly-intake.mjs';
import { projectWorkMatch, sameProjectEdition } from './project-enrichment.mjs';
import { authorEdition } from './project-authors.mjs';

const normalize = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase();
const text = (value, length = 400) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const SOURCES = ['library', 'weekly', 'online', 'project'];

export function pageOptions(params) {
  const start = Number(params.get('offset'));
  const size = Number(params.get('limit'));
  return { offset: Number.isSafeInteger(start) && start >= 0 ? start : 0, limit: Math.max(1, Math.min(100, Math.trunc(size) || 20)) };
}

function page(records, { offset, limit }) {
  return { total: records.length, offset, limit, results: records.slice(offset, offset + limit) };
}

export function projectSearchInput(project, topicId, input = {}) {
  requireProject(input && typeof input === 'object' && !Array.isArray(input), 'Provide search options.');
  const sources = input.sources ?? ['project', 'library'];
  requireProject(Array.isArray(sources) && sources.length && sources.every(source => PROJECT_SOURCES.includes(source)), 'Choose a literature source.');
  return {
    q: text(input.q), sources: [...new Set(sources)], scope: topicScope(project, topicId, input.scope),
    descendants: input.descendants === true, exact: input.exact === true,
    fulltext: input.fulltext === true,
    author: text(input.author, 160), authorExact: input.authorExact === true, venue: text(input.venue, 200), type: text(input.type, 30),
    sort: ['year-desc', 'year-asc', 'citations'].includes(input.sort) ? input.sort : 'relevance',
  };
}

export function projectBibliography(paper, source = 'library') {
  const row = bibliographyRecord(paper, source);
  if (source === 'library' && paper.url) {
    let url;
    try { url = new URL(paper.url); } catch {}
    if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && !row.links.some(item => item.url === url.href)) {
      row.links.push({ label: /\.pdf$/i.test(url.pathname) ? 'PDF' : 'Paper page', url: url.href });
      row.url ||= url.href;
    }
  }
  if (source === 'library' && paper.pdf?.storedName) {
    row.links.push({ label: 'Library PDF', url: `/paper/${paper.id}?view=paper` });
  }
  const hasPdf = row.links.some(item => ['PDF', 'Library PDF'].includes(item.label));
  return {
    ...row,
    hasPdf,
    completeness: row.abstract || row.links.length ? 'enriched' : 'basic',
  };
}

export function weeklyRecord(paper, week) {
  const record = projectBibliography({
    ...paper, authors: paper.authors.join(' and '), type: 'preprint', year: paper.published.slice(0, 4),
    doi: paper.doi?.toLowerCase().startsWith('10.48550/arxiv.') ? paper.doi : '',
  }, 'weekly');
  // A weekly result is a preprint. The source may name a separate published version.
  record.links = [{ label: 'arXiv', url: paper.url }, { label: 'PDF', url: paper.pdfUrl }];
  record.url = paper.url;
  return {
    ...record, week, version: paper.version, published: paper.published,
    observations: [{ source: 'weekly', week, arxiv: paper.arxiv, version: paper.version, relatedDoi: paper.doi, published: paper.published, matches: paper.matches }],
  };
}

export async function fileWeeklyCandidates(projects, archive) {
  const mapped = project => project.topics.some(topic => topic.weeklyTopicIds?.length);
  if (!projects.data.projects.some(mapped) || !archive.papers.length) return;
  return projects.mutate(draft => {
    const byWeeklyTopic = new Map();
    for (const paper of archive.papers) for (const topicId of new Set(paper.matches.map(match => match.topicId))) {
      const matches = byWeeklyTopic.get(topicId) ?? [];
      matches.push(paper);
      byWeeklyTopic.set(topicId, matches);
    }
    for (const project of draft.projects.filter(mapped)) {
      let changed = false;
      for (const topic of project.topics) {
        const records = new Set((topic.weeklyTopicIds ?? []).flatMap(id => byWeeklyTopic.get(id) ?? []));
        if (!records.size) continue;
        const scope = topicScope(project, topic.id);
        const observed = new Set(project.papers.filter(paper => paper.assignments.some(item => item.topicId === topic.id))
          .flatMap(paper => paper.observations.filter(row => row.source === 'weekly' && row.week === archive.week)
            .map(row => JSON.stringify([row.arxiv, row.version, row.matches]))));
        const additions = [];
        for (const file of records) {
          if (observed.has(JSON.stringify([file.arxiv, file.version, file.matches]))) continue;
          const record = weeklyRecord(file, archive.week);
          if (!scopeMatches(record, { scope })) continue;
          additions.push({ source: 'weekly', record, observations: record.observations });
        }
        for (let offset = 0; offset < additions.length; offset += 100) {
          projects.assignPapers(project, topic.id, additions.slice(offset, offset + 100));
          changed = true;
        }
      }
      if (changed) project.updatedAt = new Date(Math.max(Date.now(), Date.parse(project.updatedAt) + 1)).toISOString();
    }
  });
}

function projectEntry(entry, lookupLibrary, topicIds) {
  const current = entry.libraryId ? lookupLibrary(entry.libraryId) : null;
  const assignments = entry.assignments.filter(assignment => topicIds.has(assignment.topicId));
  const available = current || !entry.libraryId || entry.observations.some(item => item.source !== 'library');
  const snapshot = current || (available ? entry.record : { title: 'Unavailable library paper' });
  const enrichment = available && entry.enrichment?.edition && sameProjectEdition(snapshot, entry.enrichment.edition) ? entry.enrichment : null;
  const fills = Object.fromEntries(Object.entries(enrichment?.metadata ?? {}).filter(([key]) => !snapshot[key]));
  const bibliography = projectBibliography(available ? { ...snapshot, ...fills } : snapshot, current ? 'library' : snapshot.source ?? 'project');
  if (enrichment?.links) {
    const already = new Set(bibliography.links.map(item => item.url));
    bibliography.links.push(...enrichment.links.filter(item => !already.has(item.url)));
    bibliography.hasPdf ||= bibliography.links.some(item => item.label === 'PDF');
    if (bibliography.links.length) bibliography.completeness = 'enriched';
  }
  const weekly = entry.observations.filter(observation => observation.source === 'weekly')
    .sort((a, b) => (Number(b.version?.slice(1)) || 0) - (Number(a.version?.slice(1)) || 0) || b.week.localeCompare(a.week))[0];
  if (weekly && !current) {
    const url = `https://arxiv.org/abs/${weekly.arxiv}${weekly.version || ''}`;
    const pdfUrl = `https://arxiv.org/pdf/${weekly.arxiv}${weekly.version || ''}`;
    bibliography.links = [{ label: 'arXiv', url }, { label: 'PDF', url: pdfUrl }];
    bibliography.url = url;
  }
  const tracks = new Set(assignments.map(assignment => assignment.track).filter(Boolean));
  const citationMetrics = entry.citationMetrics;
  const verifiedCount = available && citationMetrics?.edition && sameProjectEdition(snapshot, citationMetrics.edition)
    ? { openAlexId: citationMetrics.openAlexId, citationCount: citationMetrics.citationCount, retrievedAt: citationMetrics.retrievedAt } : {};
  return {
    ...bibliography, ...verifiedCount, id: entry.id, ...(current ? { libraryId: current.id } : {}), available: Boolean(available),
    source: 'project', assignments, track: tracks.size === 1 ? [...tracks][0] : '', observations: available ? entry.observations : [],
    tags: [...new Set(assignments.flatMap(item => item.labels.map(label => label.name)))],
    ...(available && entry.verifiedWork && projectWorkMatch(bibliography, entry.verifiedWork) ? { verifiedWork: entry.verifiedWork } : {}),
    authorReviews: available ? entry.authorReviews ?? [] : [],
    ...(enrichment ? { enrichment: {
      source: enrichment.source, retrievedAt: enrichment.retrievedAt, conflicts: enrichment.conflicts, publishedDoi: enrichment.publishedDoi,
    } } : {}),
  };
}

function scopeMatches(row, run) {
  const year = /^\d{4}$/.test(row.year) ? Number(row.year) : null;
  if (run.scope.fromYear && (year === null || year < run.scope.fromYear)) return false;
  if (run.scope.toYear && (year === null || year > run.scope.toYear)) return false;
  return (!run.author || (run.authorExact
    ? parseAuthorNames(row.authors).some(item => normalize(item.name) === normalize(run.author))
    : normalize(row.authors).includes(normalize(run.author))))
    && (!run.venue || normalize(row.journal || row.booktitle).includes(normalize(run.venue)))
    && (!run.type || run.type === row.type);
}

function matchAndRank(records, run) {
  const eligible = records.filter(record => scopeMatches(record, run));
  const q = normalize(run.q);
  const results = !q ? eligible : run.exact
    ? eligible.filter(record => [record.title, record.abstract, record.authors, record.doi, record.arxiv].some(value => normalize(value).includes(q)))
    : searchLibrary(eligible, run.q, { rank: true });
  return results;
}

function workKey(row) {
  const doi = normalize(row.doi);
  if (doi && !doi.startsWith('10.48550/arxiv.')) return `doi:${doi}`;
  const arxiv = normalize(row.arxiv);
  if (arxiv) return `arxiv:${arxiv}`;
  if (doi) return `doi:${doi}`;
  if (row.openAlexId) return `openAlex:${row.openAlexId}`;
  if (row.source === 'library' || row.libraryId) return `library:${row.libraryId || row.id}`;
  if (row.source === 'project') return `project:${row.id}`;
  return row.url ? `url:${row.url}` : '';
}

function deduplicate(records) {
  const known = new Map(), distinct = [];
  for (const row of records) {
    const key = workKey(row);
    const prior = key && known.get(key);
    if (prior) {
      const observations = [...(prior.observations || []), ...(row.observations || [])];
      if (observations.length) prior.observations = observations;
    } else {
      if (key) known.set(key, row);
      distinct.push(row);
    }
  }
  return distinct;
}

function sortRows(rows, sort) {
  if (sort === 'citations') return rows.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1));
  if (sort.startsWith('year')) {
    const direction = sort === 'year-desc' ? -1 : 1;
    return rows.sort((a, b) => !a.year ? Number(Boolean(b.year)) : !b.year ? -1 : direction * a.year.localeCompare(b.year));
  }
  return rows;
}

function projectRows(project, topics, lookupLibrary) {
  return project.papers.filter(entry => entry.assignments.some(assignment => topics.has(assignment.topicId)))
    .map(entry => projectEntry(entry, lookupLibrary, topics));
}

const workId = row => row.verifiedWork?.id || row.id;
const publicationYear = row => /^\d{4}$/.test(row.year) ? row.year : '';
const hasDate = row => Boolean(publicationYear(row));

function workGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = workId(row), versions = groups.get(key) ?? [];
    versions.push(row);
    groups.set(key, versions);
  }
  return groups;
}

function preferredEdition(versions) {
  return versions.find(item => item.doi && !item.doi.toLowerCase().startsWith('10.48550/arxiv.') && hasDate(item))
    ?? versions.find(hasDate) ?? versions[0];
}

export function projectPapers(project, topicId, params, lookupLibrary, { metrics, ratings, matchLibrary } = {}) {
  const topics = relatedTopicIds(project, topicId, params.get('descendants') === '1');
  const records = projectRows(project, topics, lookupLibrary);
  const collection = params.get('collection');
  if (matchLibrary) for (const row of records) {
    if (row.available && !row.libraryId) row.matchedLibraryId = matchLibrary(row);
  }
  const completeness = params.get('completeness'), status = params.get('status'), type = params.get('type');
  const ranks = params.getAll('rank').filter(Boolean).slice(0, 4);
  const matchRating = row => {
    const summary = ratings?.(row) ?? [];
    return ranks.every(rank => summary.some(item => item.status === 'verified' && item.grades.some(grade => `${item.catalog}:${grade.rank}` === rank)));
  };
  const date = params.get('date'), label = params.get('label'), labelKind = params.get('labelKind');
  const range = Object.fromEntries(['fromYear', 'toYear'].filter(key => params.has(key)).map(key => [key, params.get(key)]));
  const run = projectSearchInput(project, topicId, { q: params.get('q'), sort: params.get('sort'), scope: range });
  const author = params.get('authorKey');
  const scoped = records.filter(row => scopeMatches(row, { scope: Object.keys(range).length ? run.scope : {} })
    && (!author || knownAuthorships(row, metrics?.(row)).some((item, index) => authorKey(item, row.id, index) === author)));
  const groups = workGroups(scoped);
  const labels = row => row.assignments.flatMap(item => item.labels).filter(tag => !labelKind || tag.kind === labelKind);
  const gaps = { 'missing-pdf': row => row.hasPdf, 'missing-abstract': row => Boolean(row.abstract), 'missing-paper': row => Boolean(row.url) };
  for (const row of records) {
    const known = metrics?.(row);
    if (known) Object.assign(row, known);
  }
  const selected = scoped.filter(row => (collection !== 'outside' || row.available && !row.libraryId && !row.matchedLibraryId)
    && (collection !== 'library' || row.libraryId || row.matchedLibraryId)
    && (!status || row.assignments.some(item => item.status === status))
    && (!type || row.type === type)
    && (!label || (label === 'Unclassified' && !labels(row).length) || labels(row).some(item => item.name === label))
    && (date === null || publicationYear(preferredEdition(groups.get(workId(row)))) === date)
    && (!completeness || (gaps[completeness]
      ? !groups.get(workId(row)).some(gaps[completeness]) : ({
      basic: row.completeness === 'basic', arxiv: Boolean(row.arxiv), paper: Boolean(row.url),
      pdf: row.hasPdf,
    })[completeness]))
    && (!ranks.length || matchRating(row)));
  const filtered = sortRows(matchAndRank(selected, { ...run, scope: {} }), run.sort);
  const result = page(filtered, pageOptions(params));
  for (const row of result.results) row.venueRatings = ratings?.(row).map(({ catalog, status, grades }) => ({ catalog, status, ranks: [...new Set((grades ?? []).map(item => item.rank))] })) ?? [];
  return result;
}

function knownAuthorships(paper, work) {
  return parseAuthorNames(paper.authors, { deduplicate: false }).map((name, index) => {
    const position = index + 1, saved = paper.authorReviews.find(item => item.position === position && item.edition === authorEdition(paper) && normalize(item.original) === normalize(name.name));
    if (saved) return saved.match ?? name;
    return work?.authorships.find(item => item.position === position && normalize(item.name) === normalize(name.name)) ?? name;
  });
}

function authorKey(author, paperId, index) {
  return author.orcid ? `orcid:${author.orcid}` : author.openAlexId ? `openalex:${author.openAlexId}`
    : author.dblpId ? `dblp:${author.dblpId}` : `${paperId}/${index}`;
}

export function projectAuthors(project, topicId, params, lookupLibrary, metrics) {
  const topics = relatedTopicIds(project, topicId, params.get('descendants') === '1');
  const groups = new Map();
  for (const paper of projectRows(project, topics, lookupLibrary)) {
    const work = metrics(paper), authors = knownAuthorships(paper, work);
    authors.forEach((author, position) => {
      const key = authorKey(author, paper.id, position);
      const group = groups.get(key) ?? { ...author, key, verified: Boolean(author.openAlexId || author.orcid || author.dblpId), papers: [], works: new Set(), coauthors: new Set(), topicIds: new Set() };
      if (!group.papers.some(item => item.id === paper.id)) {
        group.papers.push({ id: paper.id, title: paper.title, year: paper.year, libraryId: paper.libraryId, url: paper.url });
        group.works.add(paper.verifiedWork?.id || work?.openAlexId || paper.openAlexId || paper.id);
      }
      for (const assignment of paper.assignments) group.topicIds.add(assignment.topicId);
      for (const [index, coauthor] of authors.entries()) if (index !== position) group.coauthors.add(coauthor.name);
      groups.set(key, group);
    });
  }
  const q = normalize(params.get('q'));
  const rows = [...groups.values()].filter(row => !q || normalize(row.name).includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  return page(rows.map(({ works, coauthors, topicIds, ...row }) => ({
    ...row, paperCount: works.size, coauthors: [...coauthors].sort(), topics: project.topics.filter(item => topicIds.has(item.id)).map(({ id, title }) => ({ id, title })),
  })), pageOptions(params));
}

function timelineCounts(rows) {
  const years = new Map(), milestones = [];
  const works = workGroups(rows);
  let abstracts = 0, paperPages = 0, pdfs = 0;
  for (const versions of works.values()) {
    const row = preferredEdition(versions);
    const year = publicationYear(row);
    years.set(year, (years.get(year) ?? 0) + 1);
    if (versions.some(item => item.abstract)) abstracts++;
    if (versions.some(item => item.url)) paperPages++;
    if (versions.some(item => item.hasPdf)) pdfs++;
    const marked = versions.find(item => item.assignments.some(assignment => assignment.milestone));
    if (marked) milestones.push({ id: marked.id, title: marked.title, year, libraryId: marked.libraryId, url: marked.url });
  }
  return {
    total: works.size, abstracts, paperPages, pdfs,
    years: [...years.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([year, total]) => ({ year, total })),
    milestones: milestones.sort((a, b) => b.year.localeCompare(a.year)),
  };
}

export function projectOverview(project, topicId, params, lookupLibrary, metrics = () => null) {
  const descendants = params.get('descendants') !== '0';
  const topics = relatedTopicIds(project, topicId, descendants);
  const scope = Object.fromEntries(['fromYear', 'toYear'].filter(key => params.has(key)).map(key => [key, params.get(key)]));
  const run = projectSearchInput(project, topicId, { q: params.get('q'), scope });
  const author = params.get('authorKey');
  const rows = matchAndRank(projectRows(project, topics, lookupLibrary), run)
    .filter(paper => !author || knownAuthorships(paper, metrics(paper)).some((item, index) => authorKey(item, paper.id, index) === author));
  const groups = [];
  if (params.get('group') === 'labels') {
    const kind = params.get('kind');
    const byLabel = new Map();
    for (const row of rows) {
      const labels = new Set(row.assignments.flatMap(item => item.labels).filter(label => !kind || label.kind === kind).map(label => label.name));
      if (!labels.size) labels.add('Unclassified');
      for (const label of labels) {
        if (!byLabel.has(label)) byLabel.set(label, []);
        byLabel.get(label).push(row);
      }
    }
    for (const [title, groupedRows] of byLabel) groups.push({ title, ...timelineCounts(groupedRows) });
  } else if (descendants) {
    for (const child of project.topics.filter(item => item.parentId === topicId)) {
      const branch = relatedTopicIds(project, child.id, true);
      groups.push({ title: child.title, topicId: child.id, ...timelineCounts(rows.filter(row => row.assignments.some(item => branch.has(item.topicId)))) });
    }
  }
  return { ...timelineCounts(rows), groups };
}

export async function searchProject({ project, topicId, run, pageInput, library, lookupLibrary, intake, plugins, lookup, admitOnline, onlineSearch, arxivSearch, searchFulltext, appendOnline = false }) {
  const local = [], coverage = [];
  const textEligible = new Map();
  for (const source of SOURCES) {
    if (!run.sources.includes(source)) continue;
    if (source === 'library') {
      const records = matchAndRank(library, run).map(paper => projectBibliography(paper));
      if (run.fulltext) for (const paper of library) if (scopeMatches(paper, run)) textEligible.set(paper.id, paper);
      local.push(...records);
      coverage.push({ source, status: 'complete', matched: records.length });
    } else if (source === 'project') {
      const topics = relatedTopicIds(project, topicId, run.descendants);
      const filed = projectRows(project, topics, lookupLibrary);
      const records = matchAndRank(filed, run);
      if (run.fulltext) for (const paper of filed) if (paper.libraryId && scopeMatches(paper, run)) textEligible.set(paper.libraryId, paper);
      local.push(...records);
      coverage.push({ source, status: 'complete', matched: records.length });
    } else if (source === 'weekly') {
      let matched = 0, scanned = 0, failed = 0;
      for (const week of await intake.weeks()) {
        const year = Number(week.slice(0, 4));
        if (run.scope.fromYear && year + 1 < run.scope.fromYear || run.scope.toYear && year - 1 > run.scope.toYear) continue;
        let archive;
        try { archive = await intake.read(week); }
        catch { failed++; continue; }
        if (!archive) continue;
        const results = matchAndRank(archive.papers.map(paper => weeklyRecord(paper, week)), run);
        scanned++;
        matched += results.length;
        local.push(...results);
      }
      coverage.push({ source, status: failed ? 'partial' : 'complete', matched, weeks: scanned, failedWeeks: failed });
    }
  }
  if (run.fulltext && run.q) {
    const indexed = searchFulltext?.(run.exact ? `"${run.q.replaceAll('"', '')}"` : run.q, textEligible) ?? { status: 'off', results: [] };
    const hits = new Map(indexed.results.map(hit => [hit.paperId, { page: hit.page, snippet: hit.snippet, source: hit.source }]));
    const recorded = new Set();
    for (const row of local) {
      const id = row.source === 'library' ? row.id : row.libraryId;
      if (hits.has(id)) { row.fulltextHit = hits.get(id); recorded.add(id); }
    }
    for (const [id, hit] of hits) {
      if (recorded.has(id)) continue;
      const paper = textEligible.get(id);
      const row = paper.source === 'project' ? paper : projectBibliography(paper);
      local.push({ ...row, fulltextHit: hit });
    }
    coverage.push({ source: 'fulltext', provider: 'PDF index', status: indexed.status, matched: hits.size, limit: indexed.limit });
  }
  let externalResults = run.externalResults ?? [], onlineCursor = run.onlineCursor ?? null;
  if (run.sources.includes('online') && run.q) {
    if (run.externalResults && !appendOnline) coverage.push(...run.coverage.filter(item => item.source === 'online'));
    else if (onlineSearch && plugins.openAlex?.enabled && !isDiscoveryIdentifier(run.q)) {
      const release = admitOnline();
      try {
        const online = await onlineSearch(run.q, { ...run.scope, cursor: appendOnline ? onlineCursor : '' });
        const pageResults = online.results.map(record => ({ ...projectBibliography(record, 'openAlex'), resultKey: record.openAlexId }));
        const results = new Map(externalResults.map(item => [item.resultKey, item]));
        for (const item of pageResults) results.set(item.resultKey, item);
        externalResults = [...results.values()];
        onlineCursor = online.status === 'unavailable' ? onlineCursor : online.cursor;
        coverage.push({ source: 'online', provider: 'openAlex', status: online.status, matched: externalResults.length, providerTotal: online.total });
      } finally { release(); }
    }
    if (!run.externalResults && !externalResults.length && !coverage.some(item => item.source === 'online' && ['ok', 'preview'].includes(item.status))) {
      const params = new URLSearchParams({ source: 'online', q: run.q, limit: 100, exact: run.exact ? 1 : 0 });
      const catalog = isDiscoveryIdentifier(run.q) ? plugins : { ...plugins, openAlex: { enabled: false } };
      const fallback = await discoverPapers({ params, getLibrary: () => [], plugins: catalog, lookup, admitOnline });
      externalResults = fallback.results.map((record, index) => ({ ...projectBibliography(record, record.source), resultKey: String(index + 1) }));
      coverage.push(...fallback.coverage.map(item => ({ source: 'online', ...item })));
    }
  }
  if (run.sources.includes('arxiv') && run.q) {
    if (run.externalResults) coverage.push(...run.coverage.filter(item => item.source === 'arxiv'));
    else if (!plugins.arxiv?.enabled) coverage.push({ source: 'arxiv', status: 'disabled' });
    else if (isDiscoveryIdentifier(run.q)) coverage.push({ source: 'arxiv', status: 'title required' });
    else {
      const release = admitOnline();
      try {
        const terms = run.q.replace(/["\\]/g, ' ').trim();
        const hits = terms ? await arxivSearch(`ti:"${terms}"`, { max: 100 }) : [];
        const papers = hits.slice(0, 100).map(paper => {
          const record = projectBibliography({ ...paper, type: 'preprint', year: paper.published.slice(0, 4),
            authors: paper.authors.join(' and ') }, 'arxiv');
          return { ...record, resultKey: 'arxiv:' + record.arxiv };
        }).filter(row => row.arxiv);
        externalResults = [...externalResults, ...papers];
        coverage.push({ source: 'arxiv', status: 'preview', limit: 100, matched: papers.length });
      } catch {
        coverage.push({ source: 'arxiv', status: 'unavailable' });
      } finally { release(); }
    }
  }
  local.push(...externalResults.filter(row => scopeMatches(row, run)));
  const records = sortRows(deduplicate(local), run.sort);
  return { ...page(records, pageInput), coverage, externalResults, onlineCursor };
}

export async function resolveProjectCandidates(project, descriptors, { lookupLibrary, intake }) {
  requireProject(Array.isArray(descriptors) && descriptors.length > 0 && descriptors.length <= 100, 'Choose between 1 and 100 papers.');
  const archives = new Map();
  return Promise.all(descriptors.map(async candidate => {
    requireProject(candidate && typeof candidate === 'object' && !Array.isArray(candidate), 'Choose a paper.');
    if (candidate.libraryId) {
      const record = lookupLibrary(candidate.libraryId);
      requireProject(record, 'Library paper not found.', 404);
      return { source: 'library', record, libraryId: record.id, observations: [{ source: 'library', paperId: record.id }] };
    }
    if (candidate.week) {
      requireProject(typeof candidate.week === 'string' && WEEK_ID.test(candidate.week), 'Choose a valid collection week.');
      if (!archives.has(candidate.week)) archives.set(candidate.week, intake.read(candidate.week));
      const record = (await archives.get(candidate.week))?.papers.find(paper => paper.arxiv === candidate.arxiv);
      requireProject(record, 'Weekly paper not found.', 404);
      const view = weeklyRecord(record, candidate.week);
      return { source: 'weekly', record: view, observations: view.observations };
    }
    if (candidate.runId) {
      const run = project.runs.find(item => item.id === candidate.runId);
      const record = run?.externalResults?.find(item => item.resultKey === candidate.resultKey);
      requireProject(record, 'Search result not found.', 404);
      return { source: record.source, record, observations: [{ source: record.source, resultKey: record.resultKey, runId: run.id, searchedAt: run.searchedAt }] };
    }
    if (candidate.projectPaperId) {
      const known = project.papers.find(paper => paper.id === candidate.projectPaperId);
      requireProject(known, 'Project paper not found.', 404);
      return { projectPaperId: known.id, libraryId: known.libraryId, source: known.record.source, record: known.record, observations: known.observations };
    }
    const captureProvider = ['openAlex', 'crossref', 'arxiv', 'semanticScholar', 'dblp'].includes(candidate.captureProvider) ? candidate.captureProvider : '';
    return { source: 'manual', record: candidate, observations: [{ source: 'manual', ...(captureProvider ? { captureProvider } : {}) }] };
  }));
}
