// The magazine issue format: the monthly window, and what a valid issue and index may contain.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { articleWords, blockText, issueWindow, MAGAZINE_ID, validateIndex, validateIssue } from '../src/magazine-format.mjs';
import { makeIndex, makeIssue } from './fixtures/magazine-issue.mjs';

const invalid = (path, change) => {
  const issue = makeIssue();
  change(issue);
  assert.throws(() => validateIssue(issue), (error) => error.code === 'MAGAZINE_INVALID' && error.path === path && error.message.includes(path));
};
const feature = (issue) => issue.sections.find((item) => item.id === 'restoration-feature');

test('an issue covers the previous calendar month in Taipei time', () => {
  assert.deepEqual(issueWindow('2026-12'), { from: '2026-10-31T16:00:00.000Z', to: '2026-11-30T16:00:00.000Z' });
  assert.deepEqual(issueWindow('2027-01'), { from: '2026-11-30T16:00:00.000Z', to: '2026-12-31T16:00:00.000Z' });
  assert.equal(MAGAZINE_ID.test('2026-13'), false);
  assert.throws(() => issueWindow('2026-13'), { code: 'MAGAZINE_INVALID' });
});

test('a valid issue comes back equal, without unknown fields', () => {
  assert.deepEqual(validateIssue(makeIssue()), makeIssue());
  const extra = makeIssue({ extra: 1 });
  extra.sections[0].blocks[0].html = '<b>no</b>';
  assert.deepEqual(validateIssue(extra), makeIssue());
});

test('broken references, ids and shapes are refused with their place', () => {
  invalid('sections[4].blocks[0].content[1].ref', (issue) => { feature(issue).blocks[0].content[1].ref = 'R99'; });
  invalid('sections[4].blocks[1].id', (issue) => { feature(issue).blocks[1].id = 'res-1'; });
  invalid('sections[4].blocks[3].figure', (issue) => { feature(issue).blocks[3].figure = 'F9'; });
  invalid('sections[4].blocks[2].rows[0]', (issue) => { feature(issue).blocks[2].rows[0].pop(); });
  invalid('sections[4].blocks[0].evidence[0].ref', (issue) => { feature(issue).blocks[0].evidence[0].ref = 'constructor'; });
  invalid('sections[1].id', (issue) => { issue.sections[1].id = 'editorial'; });
});

test('language, window, links and dates are checked', () => {
  invalid('language', (issue) => { issue.language = 'zh'; });
  invalid('window', (issue) => { issue.window.to = '2026-12-31T16:00:00.000Z'; });
  invalid('refs.R1.url', (issue) => { issue.refs.R1.url = 'javascript:alert(1)'; });
  invalid('refs.R1.sourceUrl', (issue) => { issue.refs.R1.sourceUrl = 'http://papers.example/a.pdf'; });
  invalid('refs.R8.dates.accepted', (issue) => { issue.refs.R8.dates.accepted = ''; });
});

test('only reusable figures are allowed', () => {
  invalid('figures.F1.license', (issue) => { issue.figures.F1.license = 'CC BY-NC-ND'; });
  invalid('figures.F1.permission', (issue) => { issue.figures.F1.license = 'permission'; });
  const granted = makeIssue();
  Object.assign(granted.figures.F1, { license: 'permission', permission: 'Written permission from the authors, 2026-12-02', licenseUrl: '' });
  assert.equal(validateIssue(granted).figures.F1.license, 'permission');
});

test('every topic needs a feature', () => {
  invalid('sections', (issue) => { issue.sections = issue.sections.filter((item) => item.id !== 'enhancement-feature'); });
});

test('the index must account for every paper its sources found', () => {
  assert.deepEqual(validateIndex(makeIndex()), makeIndex());
  assert.throws(() => validateIndex(makeIndex({ papers: makeIndex().papers.slice(1) })), { code: 'MAGAZINE_INVALID', path: 'papers' });
  const link = makeIndex();
  link.papers[0].url = 'data:text/html,x';
  assert.throws(() => validateIndex(link), { path: 'papers[0].url' });
});

test('text and word counts come from the blocks', () => {
  const blocks = feature(makeIssue()).blocks;
  assert.equal(blockText(blocks[0]), 'The authors report 31.4 dB for Harbor.');
  assert.match(blockText(blocks[2]), /Harbor 31\.4/);
  assert.equal(articleWords({ title: 'Two words', standfirst: 'And three more', blocks: [blocks[0]] }), 12);
});
