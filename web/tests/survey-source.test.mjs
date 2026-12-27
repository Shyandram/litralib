import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectAgent } from '../src/project-agent.mjs';
import { surveySource } from '../src/survey-timeline.mjs';

const paper = { title: 'Survey of tide meters', pdf: { storedName: 'tide.pdf' } };
const excerpts = (texts, scope) => surveySource(paper, { libraryId: 'tide' }, {
  source: 'stored', pages: texts.map((body, i) => ({ page: i + 1, body })),
}, scope).passages;

test('survey excerpts span early and late developments, with stable page references and a fixed budget', () => {
  const texts = Array.from({ length: 32 }, (_, i) => 'In ' + (i < 12 ? 1990 : 1990 + i) + ', instrument ' + i + ' was developed.');
  const selected = excerpts(texts);
  assert.equal(selected.length, 12);
  assert.equal(new Set(selected.map(item => item.text.match(/\d{4}/)[0])).size, 12);
  assert.equal(selected[0].page, 1);
  assert.equal(selected.at(-1).page, 32);
  selected.forEach(({ id, page, text }, i) => {
    assert.equal(id, 'E' + (i + 1));
    assert.equal(text, texts[page - 1]);
  });
});

test('scope is applied before sampling and duplicate text does not take another slot', () => {
  const texts = ['In 1900 an early trial began.', 'In 2012 a new meter appeared.', 'In 2012 a new meter appeared.', 'In 2018 a follow-up began.'];
  assert.deepEqual(excerpts(texts, { fromYear: 2010, toYear: 2015 }).map(item => item.page), [2]);
});

test('survey selection shares the source budget across branches and respects the inherited date range', async () => {
  const library = Array.from({ length: 16 }, (_, i) => ({
    id: 's' + i, title: 'Survey of instrument ' + i, abstract: i ? 'In 2016 a new meter appeared.' : 'In 1982 a trial began.',
  }));
  const project = {
    topics: [{ id: 'root', title: 'Meters', scope: { fromYear: 2010 } }, { id: 'small', parentId: 'root' }],
    papers: library.map(({ id }, i) => ({ id, libraryId: id, assignments: [{ topicId: i === 15 ? 'small' : 'root' }] })),
  };
  const agent = new ProjectAgent({ projects: { get: () => project }, library: () => library });
  const { rows } = await agent.capture({ mode: 'timeline' }, 'member', 'project', 'root');
  assert.equal(rows.length, 12);
  assert.ok(rows.some(row => row.descriptor.linkedLibraryId === 's15'));
  assert.ok(rows.every(row => row.descriptor.linkedLibraryId !== 's0'));
});

test('survey and systematic review search results share the remaining online slots', async () => {
  const agent = new ProjectAgent({ library: () => [], references: { search: async query => ({
    results: Array.from({ length: 14 }, (_, i) => ({
      title: query + ' of instrument ' + i, abstract: 'In 2016 a new meter appeared.',
      doi: '10.1234/' + (query.endsWith('review') ? 'review' : 'survey') + i,
    })),
  }) } });
  const rows = await agent.captureSurveys({ useOnline: true }, { topics: [{ id: 'root' }], papers: [] }, 'root', 'tide');
  assert.equal(rows.length, 12);
  assert.equal(rows.filter(row => row.title.includes('systematic review')).length, 6);
});

test('dated reference lists do not displace narrative evidence', () => {
  const references = Array.from({ length: 10 }, (_, i) => '[' + i + '] A. Author. Meter ' + i + '. In Proceedings of the Tide Meeting, 2015.').join(' ');
  assert.deepEqual(excerpts([references, 'In 2014 the first field trials began.']).map(item => item.page), [2]);
});
