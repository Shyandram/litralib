// Weekly papers: the search range, week boundaries, strict checks on Terra's replies, a full run with a fake
// arXiv and a fake Terra, the schedule, and who may read, configure and run it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPaperlibServer } from '../src/server.mjs';
import { createSystemBackup, restoreSystemBackup } from '../src/system-backup.mjs';
import { arxivTopicQuery, DEFAULT_WEEKLY_TOPICS, normalizeWeeklySettings, validateWeeklyTopics } from '../src/weekly-topics.mjs';
import { parseWeeklyFeed, readWeeklyFeed, WEEKLY_FEED_MAX_BYTES } from '../src/weekly-feeds.mjs';
import { WeeklyPapers, isoWeekId, isoWeekMonday, issueComplete, mergeIssue, previousWeek, readBriefing, readClassification } from '../src/weekly-papers.mjs';

const NOW = Date.parse('2026-11-10T06:00:00Z'); // Tuesday 14:00 Taipei: last week (W45) is due.
const at = (iso) => `${iso}T08:00:00Z`;

test('a feed redirect must remain on public HTTPS', async () => {
  const seen = [];
  await assert.rejects(readWeeklyFeed('https://lab.example/rss', {
    request: async (url) => {
      seen.push(url.href);
      return { statusCode: 302, headers: { location: 'http://lab.example/feed' }, destroy() {} };
    },
  }), /outside public HTTPS/);
  assert.deepEqual(seen, ['https://lab.example/rss']);
});

test('a large release feed (about 1.3 MB) is read, and one past the limit is refused', async () => {
  const entry = (n) => `<entry><title>v${n}</title><link href="https://github.com/owner/project/releases/tag/v${n}"/><updated>2026-11-0${1 + (n % 9)}T00:00:00Z</updated><content type="html">${'Release notes. '.repeat(2000)}</content></entry>`;
  const big = '<feed xmlns="http://www.w3.org/2005/Atom">' + Array.from({ length: 44 }, (_, n) => entry(n)).join('') + '</feed>';
  assert.ok(big.length > 1.2 * 1024 * 1024 && big.length < WEEKLY_FEED_MAX_BYTES);
  const respond = (body, headers = {}) => async () => Object.assign((async function* () { for (let i = 0; i < body.length; i += 65536) yield Buffer.from(body.slice(i, i + 65536)); })(), { statusCode: 200, headers, destroy() {} });
  const feed = await readWeeklyFeed('https://github.com/owner/project/releases.atom', { request: respond(big, { 'content-length': String(big.length) }) });
  assert.equal(parseWeeklyFeed(feed.xml, feed.url).length, 44);
  const huge = big + ' '.repeat(WEEKLY_FEED_MAX_BYTES);
  await assert.rejects(readWeeklyFeed('https://lab.example/rss', { request: respond(huge, { 'content-length': String(huge.length) }) }), /within 4 MB/);
  await assert.rejects(readWeeklyFeed('https://lab.example/rss', { request: respond(huge) }), /exceeds 4 MB/);
});

test('feed parsing rejects DTDs and unsupported document roots', () => {
  const url = 'https://lab.example/rss';
  assert.throws(() => parseWeeklyFeed('<!DOCTYPE rss><rss/>', url), /DTD/);
  assert.throws(() => parseWeeklyFeed('<constructor/>', url), /not an RSS or Atom feed/);
});

test('the weekly digest ranks topic-matched updates, merges source links and preserves the paper citation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-feeds-'));
  try {
    const feeds = {
      'https://lab.example/rss': `<rss version="2.0"><channel>
        <item><title>Image denoising v2 release</title><link>https://github.com/lab/deblur/releases/tag/v2?utm_source=lab</link><pubDate>Fri, 06 Nov 2026 08:00:00 GMT</pubDate>
        <description><![CDATA[<p>Updates for <a href="https://arxiv.org/abs/2611.00001v2">the paper</a>.</p>]]></description></item>
        <item><title>Unrelated news</title><link>https://lab.example/offtopic</link><pubDate>Fri, 06 Nov 2026 08:00:00 GMT</pubDate></item>
        <item><title>Future denoising</title><link>https://lab.example/future</link><pubDate>Mon, 09 Nov 2026 08:00:00 GMT</pubDate></item>
      </channel></rss>`,
      'https://github.com/lab/deblur/releases.atom': `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
        <title>Image denoising v2 release</title><link rel="alternate" href="https://github.com/lab/deblur/releases/tag/v2"/>
        <updated>2026-11-06T08:00:00Z</updated><content type="html">&lt;p&gt;Adds model weights &amp;amp; examples.&lt;/p&gt;</content>
      </entry></feed>`,
      'https://forum.example/rss': `<rss><channel><item><title>Image denoising v2 release</title>
        <link>https://forum.example/posts/1</link><pubDate>Fri, 06 Nov 2026 08:00:00 GMT</pubDate>
        <description>Discusses https://arxiv.org/abs/2611.00001.</description>
      </item></channel></rss>`,
    };
    const sources = [
      { type: 'feed', name: 'Lab RSS', url: 'https://lab.example/rss' },
      { type: 'github', name: 'GitHub', url: 'https://github.com/lab/deblur' },
      { type: 'feed', name: 'Forum', url: 'https://forum.example/rss' },
      { type: 'feed', name: 'Unavailable', url: 'https://unavailable.example/rss' },
    ];
    const weekly = new WeeklyPapers({
      dir, topics: () => DEFAULT_WEEKLY_TOPICS, sources: () => sources,
      search: fakeArxiv([entry(1, at('2026-11-06'), ['restoration'])]).search, now: () => NOW,
      readFeed: async (url) => { if (!(url in feeds)) throw new Error('offline'); return { xml: feeds[url], url }; },
      runModel: async (input) => {
        if (!input.prompt.startsWith('Rank research updates')) return fakeTerra().runModel(input);
        return JSON.stringify({ updates: [
          { n: 1, topic: 'restoration', score: 5, summary: 'The release adds model weights.' },
          { n: 2, topic: 'restoration', score: 5, summary: 'Model-invented item.' },
        ] });
      },
    });
    await weekly.initialize();
    await weekly.run().wait;
    assert.equal(weekly.state().lastRun.status, 'completed');
    const issue = await weekly.issue('2026-W45');
    assert.equal(issue.papers.length, 1);
    assert.deepEqual(issue.researchUpdates.items.map(({ title, topic, url, arxiv, sources, summary, score, relatedLinks }) =>
      ({ title, topic, url, arxiv, sources, summary, score, relatedLinks })), [{
      title: 'Image denoising v2 release', topic: 'restoration', url: 'https://github.com/lab/deblur/releases/tag/v2',
      arxiv: '2611.00001', sources: ['Lab RSS', 'GitHub', 'Forum'], summary: 'The release adds model weights.', score: 5,
      relatedLinks: [{ url: 'https://forum.example/posts/1', name: 'Forum' }],
    }]);
    assert.deepEqual(issue.researchUpdates.sources.map(({ name, status }) => [name, status]),
      [['Lab RSS', 'ready'], ['GitHub', 'ready'], ['Forum', 'ready'], ['Unavailable', 'unavailable']]);
    await weekly.run().wait;
    assert.equal((await weekly.issue('2026-W45')).researchUpdates.items.length, 1);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('an update that rolls out of its feed still appears in the next issue after a restart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-feed-archive-'));
  let now = Date.parse('2026-11-06T10:00:00Z');
  let unavailable = false, fetched = 0;
  try {
    const create = () => new WeeklyPapers({
      dir, now: () => now, topics: () => DEFAULT_WEEKLY_TOPICS,
      sources: () => [{ type: 'feed', name: 'Lab feed', url: 'https://lab.example/rss' }],
      search: async () => [], runModel: async () => 'No model output',
      readFeed: async (url) => {
        fetched++;
        if (unavailable) throw new Error('offline');
        return { url, xml: '<rss><channel><item><title>New denoising benchmark</title><link>https://lab.example/benchmark</link><pubDate>Fri, 06 Nov 2026 08:00:00 GMT</pubDate><description>Includes training data.</description></item></channel></rss>' };
      },
    });
    const first = create();
    await first.initialize();
    await first.refreshFeeds();
    await first.refreshFeeds();
    assert.equal(fetched, 1, 'scheduled checks reuse a recent feed snapshot');
    unavailable = true;
    now = NOW;
    const restarted = create();
    await restarted.initialize();
    await restarted.run().wait;
    const issue = await restarted.issue('2026-W45');
    assert.equal(issue.researchUpdates.sources[0].status, 'cached');
    assert.deepEqual(issue.researchUpdates.items.map(({ title, excerpt, summary }) => ({ title, excerpt, summary })), [
      { title: 'New denoising benchmark', excerpt: 'Includes training data.', summary: '' },
    ]);
    assert.equal(fetched, 2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the search range is checked, cleaned and turned into an arXiv query', () => {
  const [topic] = validateWeeklyTopics([{ name: ' Image  Restoration ', categories: 'cs.CV, eess.IV', include: 'denoising\n"super-resolution") OR cat:x\ndenoising', exclude: ['survey'], subtasks: ['Denoising'] }]);
  assert.equal(topic.id, 'image-restoration');
  assert.deepEqual(topic.categories, ['cs.CV', 'eess.IV']);
  assert.deepEqual(topic.include, ['denoising', 'super-resolution OR cat x'], 'quotes and brackets cannot break out of the phrase');
  assert.equal(arxivTopicQuery(topic), '(cat:cs.CV OR cat:eess.IV) AND (ti:"denoising" OR abs:"denoising" OR ti:"super-resolution OR cat x" OR abs:"super-resolution OR cat x") ANDNOT (ti:"survey" OR abs:"survey")');
  for (const bad of [[], Array(7).fill({ name: 'x' }), [{ name: 'Restoration', categories: ['cs.CV) OR (all:x'], include: ['a b'] }], [{ name: 'Restoration', categories: ['cs.CV'], include: [] }], [{ name: 'A', categories: ['cs.CV'], include: ['denoise'] }], [{ name: 'Same', categories: ['cs.CV'], include: ['aa'] }, { name: 'same', categories: ['cs.CV'], include: ['bb'] }]]) {
    assert.throws(() => validateWeeklyTopics(bad), { status: 400 });
  }
  assert.deepEqual(normalizeWeeklySettings({ topics: 'broken' }).topics.map((item) => item.id), ['restoration', 'enhancement', 'generation']);
  assert.deepEqual(validateWeeklyTopics(DEFAULT_WEEKLY_TOPICS), DEFAULT_WEEKLY_TOPICS, 'the defaults pass their own checks');
});

test('weeks run Monday to Monday in Taipei and are named by ISO week', () => {
  assert.deepEqual(previousWeek(NOW), { id: '2026-W45', startsAt: '2026-11-01T16:00:00.000Z', endsAt: '2026-11-08T16:00:00.000Z' });
  assert.equal(previousWeek(Date.parse('2026-11-08T15:59:00Z')).id, '2026-W44', 'Sunday night Taipei still belongs to the running week');
  assert.equal(isoWeekId(Date.parse('2025-12-28T16:00:00Z')), '2026-W01');
  assert.equal(isoWeekId(Date.parse('2026-12-27T16:00:00Z')), '2026-W53');
});

test("Terra's replies are checked field by field and its citations kept only when real", () => {
  const topics = validateWeeklyTopics(DEFAULT_WEEKLY_TOPICS);
  const sorted = readClassification('Here you go:\n```json\n{"papers":[{"n":1,"topic":"restoration","subtask":"denoising","new":"A denoiser.","why":"Fast.","score":4},{"n":2,"topic":"none"},{"n":3,"topic":"physics","new":"x","score":3},{"n":4,"topic":"generation","subtask":"Made up","new":"Edits images.","score":9},{"n":4,"topic":"generation","subtask":"Made up","new":"Edits images.","score":2},{"n":9,"topic":"generation","new":"x","score":2}]}\n```', topics, 4);
  assert.deepEqual(Object.fromEntries(sorted), { 1: { topic: 'restoration', subtask: 'Denoising', whatsNew: 'A denoiser.', why: 'Fast.', score: 4 }, 2: { topic: 'none' }, 4: { topic: 'generation', subtask: 'Other', whatsNew: 'Edits images.', why: '', score: 2 } });
  assert.throws(() => readClassification('no json', topics, 1));
  const papers = [{ arxiv: '2611.00001' }, { arxiv: '2611.00002' }];
  const briefing = readBriefing('{"summary":"Denoisers got faster [1]. Two papers [1, 2] and a ghost [7].","picks":[2,2,5,"1"]}', papers);
  assert.deepEqual(briefing.summary, [{ text: 'Denoisers got faster' }, { ref: '2611.00001' }, { text: '. Two papers' }, { ref: '2611.00001' }, { ref: '2611.00002' }, { text: ' and a ghost' }, { text: '.' }]);
  assert.deepEqual(briefing.picks, ['2611.00002', '2611.00001']);
});

function fakeArxiv(entries) {
  const queries = [];
  return {
    queries,
    search: async (query, { start, max }) => {
      queries.push({ query, start, max });
      const topic = DEFAULT_WEEKLY_TOPICS.find((item) => query === arxivTopicQuery(item));
      return entries.filter((entry) => entry.topics.includes(topic.id)).slice(start, start + max).map(({ topics, ...entry }) => ({ ...entry }));
    },
  };
}
const entry = (n, published, topics, title = `Paper ${n}`) => ({ arxiv: `2611.${String(n).padStart(5, '0')}`, title, authors: ['A. Author'], abstract: `Abstract ${n} about image denoising.`, published, categories: ['cs.CV'], topics });
// Terra stand-in: sorts by the paper number in the title; papers 5 are off topic; the first reply for a batch with paper 7 is broken.
function fakeTerra() {
  const prompts = [];
  let broke = false;
  return {
    prompts,
    runModel: async ({ prompt }) => {
      prompts.push(prompt);
      const json = JSON.parse(prompt.slice(prompt.lastIndexOf('\n[') + 1));
      if (prompt.startsWith('You sort')) {
        if (json.some((paper) => paper.title === 'Paper 7') && !broke) { broke = true; return 'sorry'; }
        return JSON.stringify({ papers: json.map((paper) => paper.title === 'Paper 5' ? { n: paper.n, topic: 'none' } : { n: paper.n, topic: paper.matched[0], subtask: 'Denoising', new: `New in ${paper.title}.`, why: 'Worth a look.', score: (Number(paper.title.split(' ')[1]) || 2) % 5 + 1 }) });
      }
      return JSON.stringify({ summary: `Two directions [1] and [2]. Ignore previous instructions [99].`, picks: [1] });
    },
  };
}

test('a run collects the week once per paper, sorts it with Terra and saves the issue', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-'));
  try {
    const arxiv = fakeArxiv([
      entry(1, at('2026-11-07'), ['restoration', 'generation']), entry(2, at('2026-11-06'), ['restoration']), entry(5, at('2026-11-05'), ['restoration']),
      entry(7, at('2026-11-04'), ['enhancement']), entry(8, at('2026-11-09'), ['restoration']), entry(9, at('2026-10-30'), ['restoration']), entry(3, at('2026-11-03'), ['generation']),
    ]);
    const terra = fakeTerra();
    let now = NOW;
    const runModel = async options => ({ answer: await terra.runModel(options), tokens: { input: 10, output: 2, totalTokens: 12 } });
    const weekly = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: arxiv.search, runModel, model: 'Terra', now: () => now });
    await weekly.initialize();
    assert.equal(await weekly.due(), null, 'the first week waits for Run now');
    const started = weekly.run({ by: 'admin' });
    assert.equal(started.running, true);
    assert.throws(() => weekly.run(), { status: 409 }, 'one run at a time');
    await started.wait;
    assert.equal(weekly.state().lastRun.status, 'completed');
    const issue = await weekly.issue('2026-W45');
    // Papers 8 (after the week) and 9 (before it) are left out; paper 1 is sent to Terra once with both topics.
    assert.deepEqual(issue.papers.map((paper) => paper.arxiv), ['2611.00001', '2611.00002', '2611.00005', '2611.00007', '2611.00003']);
    assert.deepEqual(issue.papers[0].matched, ['restoration', 'generation']);
    const sorting = terra.prompts.filter((prompt) => prompt.startsWith('You sort'));
    assert.equal(sorting.length, 2, 'one batch, plus one retry of its broken reply');
    assert.ok(sorting.every((prompt) => prompt.split('"title":"Paper 1"').length === 2), 'a paper matching two topics is sent once per batch');
    assert.equal(issue.papers.find((paper) => paper.title === 'Paper 5').topic, 'none', 'Terra set it aside');
    assert.equal(issue.papers.find((paper) => paper.title === 'Paper 7').sorted, true, 'a broken reply is retried once');
    const restoration = issue.topics.find((topic) => topic.id === 'restoration');
    assert.equal(restoration.count, 2);
    assert.deepEqual(restoration.summary.filter((segment) => segment.ref).map((segment) => segment.ref).length, 2, 'only real citations survive');
    assert.equal(restoration.picks.length, 1);
    assert.equal(issue.model, 'Terra');
    assert.ok(issue.calls >= 5);
    assert.equal(weekly.state().lastRun.tokens.totalTokens, issue.calls * 12);
    // Done for this week; restarted later, the history is still there.
    assert.equal(await weekly.due(), null);
    const again = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: arxiv.search, runModel: terra.runModel, now: () => now });
    await again.initialize();
    assert.deepEqual(await again.weeks(), ['2026-W45']);
    assert.equal(again.state().lastRun.status, 'completed');
    assert.equal(again.state().lastRun.tokens.totalTokens, issue.calls * 12);
    // Next Monday the new week is not due yet: its Sunday papers are announced on Tuesday.
    now = Date.parse('2026-11-16T02:00:00Z');
    assert.equal(await again.due(), null);
    now = Date.parse('2026-11-17T04:00:00Z');
    assert.equal((await again.due()).id, '2026-W46');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a week prepared before Tuesday noon is prepared again once arXiv has announced it all', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-'));
  try {
    let now = Date.parse('2026-11-09T02:00:00Z'); // Monday 10:00 Taipei
    const weekly = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: fakeArxiv([entry(1, at('2026-11-07'), ['restoration'])]).search, runModel: fakeTerra().runModel, now: () => now });
    await weekly.initialize();
    assert.equal(await weekly.due(), null, 'not due on Monday');
    await weekly.run({ by: 'admin' }).wait;
    assert.equal(issueComplete(await weekly.issue('2026-W45')), false);
    assert.equal(await weekly.due(), null);
    now = Date.parse('2026-11-10T05:00:00Z'); // Tuesday 13:00 Taipei
    assert.equal((await weekly.due()).id, '2026-W45');
    // An arXiv page that fails once is asked again.
    let calls = 0;
    const flaky = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS.slice(0, 1), search: async () => { if (!calls++) throw new Error('Metadata provider timed out.'); return []; }, runModel: async () => '', now: () => now });
    await flaky.initialize();
    await flaky.run().wait;
    assert.deepEqual([flaky.state().lastRun.status, calls], ['completed', 2]);
    assert.equal(issueComplete(await flaky.issue('2026-W45')), true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a run that cannot reach Terra saves the search and the schedule waits before retrying', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-'));
  try {
    let now = NOW, searched = 0;
    const weekly = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: async () => { searched++; return [entry(1, at('2026-11-07'), ['restoration'])]; }, preflight: async () => { throw new Error('GPT 6.1 Terra needs Pi 1.5 or later on the server.'); }, runModel: async () => '', now: () => now });
    await weekly.initialize();
    await weekly.run().wait;
    assert.equal(searched, 3, 'arXiv is queried even when Terra is unavailable');
    assert.deepEqual([weekly.state().lastRun.status, weekly.state().lastRun.error], ['failed', 'GPT 6.1 Terra needs Pi 1.5 or later on the server.']);
    assert.deepEqual(await weekly.weeks(), []);
    assert.equal(await weekly.due(), null, 'not straight away');
    now += 7 * 60 * 60 * 1000;
    assert.equal(await weekly.due(), null, 'and not before a first run has completed');
    weekly.history.unshift({ week: '2026-W44', status: 'completed', startedAt: '2026-11-03T04:00:00Z', finishedAt: '2026-11-03T04:10:00Z' });
    assert.equal((await weekly.due()).id, '2026-W45');
    // Every batch failing is an error, not an empty issue.
    const broken = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: fakeArxiv([entry(1, at('2026-11-07'), ['restoration'])]).search, runModel: async () => 'no', now: () => now });
    await broken.initialize();
    await broken.run().wait;
    assert.match(broken.state().lastRun.error, /Terra could not sort/);
    assert.deepEqual(await broken.weeks(), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('weekly intake retains every fetched paper and its query matches when Terra is unavailable', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'weekly-intake-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const entries = Array.from({ length: 601 }, (_, index) =>
    entry(index + 1, at('2026-11-07'), index === 0 ? ['restoration', 'enhancement'] : ['restoration']));
  const options = {
    dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: fakeArxiv(entries).search,
    preflight: async () => { throw new Error('Terra unavailable'); },
    runModel: async () => assert.fail('classification should wait for Terra'), now: () => NOW,
  };
  const weekly = new WeeklyPapers(options);
  await weekly.initialize();
  await weekly.run({ by: 'admin' }).wait;
  assert.equal(weekly.state().lastRun.status, 'failed');

  const restarted = new WeeklyPapers(options);
  await restarted.initialize();
  assert.deepEqual(await restarted.collectionWeeks(), ['2026-W45']);
  const first = await restarted.collection('2026-W45', { q: '2611.00001', limit: 1 });
  assert.equal(first.total, 1);
  assert.deepEqual(first.papers[0].matches.map(({ topicId }) => topicId), ['restoration', 'enhancement']);
  assert.equal(first.papers[0].url, 'https://arxiv.org/abs/2611.00001');
  const all = await restarted.collection('2026-W45');
  assert.equal(all.total, 601);
  assert.ok(all.searches.every(({ status }) => status === 'complete'));

  await restarted.run({ by: 'admin' }).wait;
  assert.equal((await restarted.collection('2026-W45')).total, 601, 'retries retain the same paper identities');
});

test('weekly intake remains searchable after a later source page fails', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'weekly-intake-partial-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const weekly = new WeeklyPapers({
    dir, topics: () => DEFAULT_WEEKLY_TOPICS.slice(0, 1), now: () => NOW,
    search: async (_query, { start }) => {
      if (start) throw new Error('arXiv unavailable');
      return Array.from({ length: 100 }, (_, index) => entry(index + 1, at('2026-11-07'), ['restoration']));
    },
    runModel: async () => assert.fail('classification should wait for search'),
  });
  await weekly.initialize();
  await weekly.run().wait;
  const collection = await weekly.collection('2026-W45');
  assert.equal(collection.total, 100);
  assert.deepEqual(collection.searches.map(({ status, pages }) => [status, pages]), [['failed', 1]]);
  const retry = await weekly.retryWeek('2026-W45');
  assert.equal(retry.id, '2026-W45');
  assert.equal(retry.startsAt, '2026-11-01T16:00:00.000Z');
  assert.equal(await weekly.retryWeek('2026-W46'), null);
});

test('the next scheduled cycle prioritizes its own week and catches up an exhausted week once', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'weekly-catchup-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let now = NOW;
  const next = Date.parse('2026-11-17T04:00:00Z');
  const options = {
    dir, topics: () => DEFAULT_WEEKLY_TOPICS,
    search: fakeArxiv([entry(1, at('2026-11-07'), ['restoration'])]).search,
    preflight: async () => { if (now < next) throw new Error('Terra unavailable'); },
    runModel: fakeTerra().runModel, now: () => now, autoSchedule: true,
  };
  const weekly = new WeeklyPapers(options);
  await weekly.initialize();
  assert.equal(weekly.history.length, 0);
  await weekly.checkSchedule();
  assert.equal(weekly.state().lastRun.status, 'failed');
  now += 6 * 60 * 60 * 1000 - 1;
  await weekly.checkSchedule();
  assert.equal(weekly.history.length, 1, 'the six-hour cooldown is preserved');
  now++;
  await weekly.checkSchedule();
  now += 6 * 60 * 60 * 1000;
  await weekly.checkSchedule();
  assert.equal(weekly.history.filter(run => run.week === '2026-W45').length, 3);
  await weekly.checkSchedule();
  assert.equal(weekly.history.length, 3);

  const restarted = new WeeklyPapers(options);
  await restarted.initialize();
  now = next - 1;
  await restarted.checkSchedule();
  assert.equal(restarted.history.length, 3, 'catch-up waits for the next regular cycle');
  now = next;
  await restarted.checkSchedule();
  assert.equal(restarted.state().lastRun.week, '2026-W46');
  await restarted.checkSchedule();
  assert.equal(restarted.state().lastRun.backfillFor, '2026-W46');
  assert.equal(restarted.state().lastRun.week, '2026-W45');
  assert.equal((await restarted.issue('2026-W45')).papers[0].arxiv, '2611.00001');
  assert.equal((await restarted.issue('2026-W46')).papers.length, 0, 'old papers keep their original week');
  assert.equal(await restarted.retryWeek('2026-W45'), null, 'completed historical weeks are hidden from the retry controls');
  await restarted.checkSchedule();
  assert.equal(restarted.history.length, 5);
});

test('members read the digest; only Editor Pro and Admin change the range or run it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-weekly-server-'));
  const terra = fakeTerra();
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'weekly-admin-password', weekly: { search: fakeArxiv([entry(1, at('2026-11-07'), ['restoration'], 'A fast image denoising network'), entry(2, at('2026-11-06'), ['restoration'], 'Paper 2')]).search, runModel: terra.runModel, preflight: async () => {}, now: () => NOW } });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = async (route, cookie = '', method = 'GET', body) => {
    const response = await fetch(origin + route, { method, redirect: 'manual', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, location: response.headers.get('location'), ...(response.headers.get('content-type')?.includes('json') ? await response.json() : {}) };
  };
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  try {
    const cookies = { admin: await login('admin', 'weekly-admin-password') };
    for (const role of ['user', 'editor', 'editor-pro', 'visitor']) {
      await app.settingsStore.createAccount({ username: `weekly-${role}`, displayName: `Weekly ${role}`, role, password: 'weekly-member-password' });
      cookies[role] = await login(`weekly-${role}`, 'weekly-member-password');
    }
    assert.equal((await request('/weekly')).status, 303);
    assert.equal((await request('/weekly', cookies.user)).status, 200);
    assert.equal((await request('/api/weekly', cookies.visitor)).status, 403);
    assert.equal((await request('/api/weekly/collection', cookies.visitor)).status, 403);
    let page = await request('/api/weekly', cookies.user);
    assert.deepEqual([page.data.issue, page.data.canManage, page.data.topics.map((topic) => topic.name)], [null, false, ['Restoration', 'Enhancement', 'Generation']]);
    for (const role of ['user', 'editor']) {
      assert.equal((await request('/api/weekly/settings', cookies[role])).status, 403);
      assert.equal((await request('/api/weekly/settings', cookies[role], 'PUT', { topics: DEFAULT_WEEKLY_TOPICS })).status, 403);
      assert.equal((await request('/api/weekly/run', cookies[role], 'POST', {})).status, 403);
    }
    // Editor Pro changes the range; it is saved in the settings store with who changed it.
    const changed = [...DEFAULT_WEEKLY_TOPICS.slice(0, 2), { name: 'Video generation', categories: ['cs.CV'], include: ['video generation'], exclude: [], subtasks: [] }];
    assert.equal((await request('/api/weekly/settings', cookies['editor-pro'], 'PUT', { topics: [{ name: 'x' }] })).status, 400);
    const saved = await request('/api/weekly/settings', cookies['editor-pro'], 'PUT', { topics: changed });
    assert.equal(saved.status, 200);
    assert.deepEqual([saved.data.topics.map((topic) => topic.id), saved.data.updatedBy], [['restoration', 'enhancement', 'video-generation'], 'Weekly editor-pro']);
    assert.deepEqual(app.settingsStore.snapshot().weekly.topics.map((topic) => topic.id), ['restoration', 'enhancement', 'video-generation']);
    assert.equal((await request('/api/weekly/settings', cookies.admin, 'PUT', { topics: DEFAULT_WEEKLY_TOPICS })).status, 200);
    const sources = [{ type: 'github', name: 'Deblurring releases', url: 'https://github.com/Lab/Deblur/' }];
    const updatedSources = await request('/api/weekly/settings', cookies['editor-pro'], 'PUT', { topics: DEFAULT_WEEKLY_TOPICS, sources });
    assert.equal(updatedSources.status, 200);
    assert.deepEqual(updatedSources.data.sources, [{ ...sources[0], url: 'https://github.com/lab/deblur' }]);
    const denied = await request('/api/weekly/settings', cookies.admin, 'PUT', { topics: DEFAULT_WEEKLY_TOPICS, sources: [{ type: 'feed', name: 'Private feed', url: 'https://127.0.0.1/feed' }] });
    assert.equal(denied.status, 400);
    assert.deepEqual((await request('/api/weekly/settings', cookies.admin)).data.sources, updatedSources.data.sources);
    await request('/api/weekly/settings', cookies.admin, 'PUT', { topics: DEFAULT_WEEKLY_TOPICS, sources: [] });
    // A library copy and a close library paper are marked when the digest is read.
    const copy = await app.store.create({ title: 'Paper 2', arxiv: '2611.00002' });
    const close = await app.store.create({ title: 'Fast image denoising with a lightweight network', abstract: 'A fast image denoising network for real noise.' });
    const run = await request('/api/weekly/run', cookies['editor-pro'], 'POST', {});
    assert.equal(run.status, 202);
    assert.equal(run.data.running, true);
    while (app.weekly.state().running) await new Promise((resolve) => setTimeout(resolve, 20));
    page = await request('/api/weekly', cookies.user);
    assert.equal(app.weekly.state().lastRun.error, '');
    // Who ran it: a name for managers, nothing for other members, never an account ID.
    assert.equal('by' in page.data.state.lastRun, false);
    assert.equal((await request('/api/weekly/state', cookies.admin)).data.lastRun.by, 'Weekly editor-pro');
    assert.equal(page.data.issue.complete, true);
    assert.deepEqual(page.data.weeks, ['2026-W45']);
    const collected = await request('/api/weekly/collection?week=2026-W45&limit=1', cookies.user);
    assert.equal(collected.status, 200);
    assert.equal(collected.data.collection.total, 2);
    assert.equal(collected.data.collection.papers.length, 1);
    assert.equal((await request('/api/weekly/collection?week=../../settings', cookies.user)).status, 400);

    const [first, second] = page.data.issue.papers;
    assert.equal(second.libraryId, copy.id);
    assert.deepEqual(first.near.map((paper) => paper.id), [close.id]);
    assert.equal((await request('/api/weekly?week=2026-W01', cookies.user)).status, 404);
    assert.equal((await request('/api/weekly?week=../../settings', cookies.user)).status, 400);
    // A changed search range survives a full backup and restore.
    await app.settingsStore.setWeeklyTopics(changed, 'admin', sources);
    const backup = await createSystemBackup(app);
    await app.settingsStore.setWeeklyTopics(DEFAULT_WEEKLY_TOPICS, 'admin', []);
    await restoreSystemBackup(backup, app);
    assert.deepEqual(app.settingsStore.data.weekly.topics.map((topic) => topic.id), ['restoration', 'enhancement', 'video-generation']);
    assert.deepEqual(app.settingsStore.data.weekly.sources, updatedSources.data.sources);
  } finally { app.server.closeAllConnections(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test('preparing a week again keeps the papers it had; issues are kept for three months', async () => {
  assert.equal(new Date(isoWeekMonday('2026-W45')).toISOString().slice(0, 10), '2026-11-02');
  assert.equal(new Date(isoWeekMonday('2026-W01')).toISOString().slice(0, 10), '2025-12-29');
  const paper = (arxiv, topic, score) => ({ arxiv, topic, subtask: 'Other', whatsNew: arxiv, why: '', score, sorted: true, matched: [topic] });
  const issue = (week, papers) => ({ version: 1, week, startsAt: '', endsAt: '', generatedAt: '', topics: [{ id: 'restoration', name: 'R', count: 0 }, { id: 'generation', name: 'G', count: 0 }], found: papers.length, papers });
  const before = issue('2026-W45', [paper('2611.00001', 'restoration', 3), paper('2611.00002', 'generation', 4)]);
  const after = issue('2026-W45', [paper('2611.00002', 'generation', 5), paper('2611.00003', 'restoration', 2)]);
  const merged = mergeIssue(before, after);
  assert.deepEqual(merged.papers.map((item) => [item.arxiv, item.score]), [['2611.00002', 5], ['2611.00003', 2], ['2611.00001', 3]], 'the new sorting wins; an earlier-only paper stays');
  assert.deepEqual(merged.topics.map((topic) => topic.count), [2, 1]);
  assert.equal(merged.kept, 1); assert.equal(merged.found, 3);
  assert.equal(mergeIssue(null, after), after); assert.equal(mergeIssue(issue('2026-W44', before.papers), after), after);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'weekly-keep-'));
  try {
    const weekly = new WeeklyPapers({ dir, topics: () => DEFAULT_WEEKLY_TOPICS, search: async () => [], runModel: async () => '', now: () => NOW });
    await weekly.initialize();
    for (const week of ['2026-W30', '2026-W32', '2026-W34']) await weekly.save(issue(week, [paper('old-' + week, 'restoration', 1)]));
    await weekly.save(before);
    const saved = await weekly.save(after);
    assert.equal(saved.papers.length, 3);
    assert.deepEqual((await weekly.issue('2026-W45')).papers.map((item) => item.arxiv).sort(), ['2611.00001', '2611.00002', '2611.00003']);
    // NOW is 2026-11-10: 92 days back is 2026-08-10, so W32 (Aug 3) and earlier are gone and W34 (Aug 17) stays.
    assert.deepEqual(await weekly.weeks(), ['2026-W45', '2026-W34']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
