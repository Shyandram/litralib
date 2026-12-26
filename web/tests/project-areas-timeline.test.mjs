import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { surveyTimeline } from '../src/survey-timeline.mjs';
import { weeklySource } from '../src/weekly-intake.mjs';

test('members can browse starting areas and save only survey milestones backed by dated sources', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-area-timeline-'));
  const password = 'fixture-survey-project-password';
  const quote = 'In 2012, early learning-based denoising systems used paired observations.';
  const onlineQuote = 'In 2018, benchmarks made comparisons of these restoration systems practical.';
  const onlineSurvey = { id: 'https://openalex.org/W878', doi: 'https://doi.org/10.1234/online-survey',
    title: 'An overview of restoration benchmarks', publication_year: 2025, type: 'review',
    abstract_inverted_index: Object.fromEntries(onlineQuote.split(' ').map((word, index) => [word, [index]])) };
  const onlineRequests = [];
  const prompts = [];
  const models = [];
  const app = await createPaperlibServer({
    dataDir, password, openAlexFetch: async url => {
      onlineRequests.push(url);
      return Response.json(url.pathname.endsWith('/W878') ? onlineSurvey : { results: [onlineSurvey] });
    }, piOptions: { runner: async ({ prompt, config }) => {
      prompts.push(prompt);
      models.push(config.piConnectionModel());
      const input = JSON.parse(prompt.split('\nINPUT:\n')[1]);
      const online = input.papers.find(paper => paper.title === onlineSurvey.title);
      if (online) return { answer: JSON.stringify({ points: [{ year: 2018, title: 'Comparable benchmarks', description: 'Benchmarks enabled comparison.',
        citations: [{ paper: online.code, excerpt: online.passages[0].id, quote: onlineQuote }] }] }), tokens: { totalTokens: 320 } };
      const [{ code, passages: [source] }] = input.papers;
      return { answer: JSON.stringify({ points: [
        { year: 2012, title: 'Paired observations', description: 'The survey describes early learning-based denoising.',
          citations: [{ paper: code, excerpt: source.id, quote }] },
        { year: 2013, title: 'Unsupported milestone', description: 'The quoted evidence contains another date.',
          citations: [{ paper: code, excerpt: source.id, quote }] },
        { year: 2012, title: 'Invented citation', description: 'A separate unsupported claim.',
          citations: [{ paper: code, excerpt: 'E99', quote }] },
      ] }), tokens: { input: 220, output: 100 } };
    } },
  });
  t.after(async () => { await app.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const survey = await app.store.create({ title: 'A survey of image restoration and denoising', abstract: `${quote} It also covers real camera noise.`, year: '2024', doi: '10.1234/fixture-survey' });
  await app.store.create({ title: 'A conference note on dinner planning', year: '2026' });
  await app.weekly.intake.save({ version: 1, week: '2026-W45', searches: [], papers: [
    { ...weeklySource({ arxiv: '2611.00001', title: 'Current restoration paper', published: '2026-11-04T09:00:00Z' }),
      matches: [{ topicId: 'restoration', query: 'image restoration' }] },
  ] });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const route = '/api/projects/areas/restoration';
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  assert.equal((await fetch(origin + route)).status, 401);
  const login = await fetch(origin + '/api/session', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  async function request(url, { method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(origin + url, { method, headers, body: body && JSON.stringify(body) });
    assert.equal(response.status, status, await response.clone().text());
    return (await response.json()).data;
  }
  const preview = await request(route);
  assert.ok(preview.subtopics.includes('Denoising'));
  assert.deepEqual(preview.library.papers.map(paper => paper.id), [survey.id]);
  assert.equal(preview.weekly.papers[0].week, '2026-W45');
  const narrowed = await request(route + '?subtopic=Denoising');
  assert.equal(narrowed.library.papers[0].id, survey.id);
  assert.equal(narrowed.weekly.total, 0, 'a broad weekly match has no confirmed subtopic');
  const specific = await request(route + '?subtopic=Denoising&question=real-noise');
  assert.equal(specific.group, 'Computer vision');
  assert.equal(specific.branches.find(branch => branch.title === 'Denoising').questions[0].title, 'Denoising real photographs');
  assert.deepEqual(specific.library.papers.map(paper => paper.id), [survey.id]);
  await request(route + '?subtopic=Deblurring&question=real-noise', { status: 404 });
  await request(route + '?subtopic=Unknown', { status: 404 });
  assert.deepEqual(await request('/api/projects'), []);
  const project = await request(route, { method: 'POST', status: 201 });
  assert.equal((await request(route, { method: 'POST', status: 201 })).id, project.id);
  assert.equal(project.paperCount, 2);
  const denoising = project.topics.find(topic => topic.title === 'Denoising');
  assert.equal(project.topics.find(topic => topic.title === 'Denoising real photographs').parentId, denoising.id);
  const base = `/api/projects/${project.id}/topics/${project.rootId}`;
  const policy = app.piService.usage.allowancePolicy();
  const model = app.config.piConnectionModel();
  policy.mode = 'tokens';
  policy.roles.admin.regular = 30_000;
  policy.rules = [{ ...model, enabled: true, rate: 125 }];
  await app.piService.usage.saveAllowancePolicy(policy);
  const capability = await request('/api/projects/agent');
  assert.equal(capability.allowance.estimate, 30_000);
  assert.equal(capability.allowance.mode, 'tokens');
  const finished = async (job) => {
    let draft = job;
    for (let attempt = 0; attempt < 50 && ['queued', 'running'].includes(draft.status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      draft = await request('/api/projects/agent/' + job.id);
    }
    assert.equal(draft.status, 'completed', draft.error);
    return draft;
  };
  const job = await finished(await request(base + '/agent', { method: 'POST', body: { mode: 'timeline' }, status: 202 }));
  const proposal = '/api/projects/agent/' + job.id;
  const receipt = app.piService.usage.history('admin').find(record => record.id === job.id);
  assert.deepEqual(models, [model]);
  assert.equal(receipt.feature, 'project-proposal');
  assert.equal(receipt.allowance.cost, 400);
  assert.equal(receipt.allowance.basis, 'measured');
  assert.deepEqual(job.draft.milestones.map(point => point.title), ['Paired observations']);
  assert.doesNotMatch(prompts[0], /dinner planning|Current restoration paper/);
  assert.deepEqual((await request(base + '/overview')).development, []);
  await request(proposal + '/apply', { method: 'POST', body: { milestones: ['T2'] }, status: 400 });
  await request(proposal + '/apply', { method: 'POST', body: { milestones: ['T1'] } });
  const [point] = (await request(base + '/overview')).development;
  assert.equal(point.year, 2012);
  assert.equal(point.citations[0].surveyYear, '2024');
  assert.equal(point.citations[0].quote, quote);
  assert.equal(point.citations[0].url, '/paper/' + survey.id);
  assert.equal(onlineRequests.length, 0);
  const onlineJob = await finished(await request(base + '/agent', { method: 'POST', body: { mode: 'timeline', useOnline: true }, status: 202 }));
  await request(`/api/projects/agent/${onlineJob.id}/apply`, { method: 'POST', body: { milestones: ['T1'] } });
  const published = (await request(base + '/overview')).development;
  assert.deepEqual(published.map(milestone => milestone.year), [2012, 2018]);
  assert.equal(published[1].citations[0].url, onlineSurvey.doi);
  assert.ok(onlineRequests.some(url => url.pathname.endsWith('/W878')));
  assert.doesNotThrow(() => app.projects.prepareRestore(app.projects.snapshot(), ['admin']));
  policy.roles.admin.regular = 400;
  await app.piService.usage.saveAllowancePolicy(policy);
  await request(base + '/agent', { method: 'POST', body: { mode: 'timeline' }, status: 429 });
  policy.rules[0].enabled = false;
  await app.piService.usage.saveAllowancePolicy(policy);
  assert.match((await request('/api/projects/agent')).allowance.error, /disabled/);
  await request(base + '/agent', { method: 'POST', body: { mode: 'timeline' }, status: 403 });
  assert.equal(prompts.length, 2);
});

test('external survey page references keep their source without a local PDF', () => {
  const citation = { page: 4, url: 'https://example.org/review.pdf#page=4' };
  const source = { surveyTimelines: [{ topicId: 'topic', points: [{ citations: [citation] }] }] };
  assert.deepEqual(surveyTimeline(source, 'topic', () => null)[0].citations[0], citation);
});
