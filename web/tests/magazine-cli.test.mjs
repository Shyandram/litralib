// The magazine commands: check an issue folder, save it as a draft, publish it by name, withdraw a figure.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { MagazineStore } from '../src/magazine-store.mjs';
import { textPdf } from './fixtures/magazine-pdf.mjs';
import { FIGURE_JPEG, FIGURE_SHA, makeIndex, makeIssue, makeSources } from './fixtures/magazine-issue.mjs';

const script = fileURLToPath(new URL('../scripts/magazine.mjs', import.meta.url));
const run = (...args) => { const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' }); return { code: result.status, text: result.stdout + result.stderr }; };

async function using(work) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-cli-'));
  const [folder, weekly, data] = ['issue', 'weekly', 'data'].map((name) => path.join(root, name));
  try {
    for (const dir of [path.join(folder, 'figures'), path.join(folder, 'sources'), weekly, data]) await fs.mkdir(dir, { recursive: true });
    const issue = makeIssue();
    for (const [id, source] of Object.entries(makeSources())) {
      const pdf = textPdf(source.pages);
      issue.refs[id].pdfSha256 = crypto.createHash('sha256').update(pdf).digest('hex');
      await fs.writeFile(path.join(folder, 'sources', `${id}.pdf`), pdf);
      await fs.writeFile(path.join(folder, 'sources', `${id}.abstract.txt`), source.abstract);
    }
    await fs.writeFile(path.join(folder, `figures/${FIGURE_SHA}.jpg`), FIGURE_JPEG);
    await fs.writeFile(path.join(folder, 'index.json'), JSON.stringify(makeIndex()));
    const save = (value) => fs.writeFile(path.join(folder, 'issue.json'), JSON.stringify(value));
    await save(issue);
    // Five Generation and three Restoration papers in November; one is in two weeks, one is from October, one is set aside.
    const paper = (n, topic, published, subtask = 'Other') => ({ arxiv: `2611.1000${n}`, topic, subtask, published });
    const november = '2026-11-05T08:00:00Z';
    await fs.writeFile(path.join(weekly, '2026-W45.json'), JSON.stringify({ papers: [1, 2, 3].map((n) => paper(n, 'generation', november)).concat([4, 5, 6].map((n) => paper(n, 'restoration', november)), paper(7, 'none', november), paper(8, 'generation', '2026-10-31T15:59:00Z')) }));
    await fs.writeFile(path.join(weekly, '2026-W46.json'), JSON.stringify({ papers: [paper(3, 'generation', november), paper(9, 'generation', '2026-11-30T15:59:00Z'), { ...paper(0, 'generation', november) }, { ...paper(0, 'generation', '2026-11-30T16:00:00Z'), arxiv: '2612.00001' }] }));
    await fs.writeFile(path.join(weekly, 'state.json'), '{}');
    await work({ folder, weekly, data, issue, save, base: ['--issue', folder, '--weekly', weekly] });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('check, draft and publish an issue folder', () => using(async ({ base, data, folder, issue, save }) => {
  const checked = run('check', ...base);
  assert.equal(checked.code, 0, checked.text);
  assert.match(checked.text, /2026-12: \d+ quotes and \d+ numbers checked, no problems\. Numbers written as words are not checked\./);
  const store = new MagazineStore({ dir: path.join(data, 'magazine') });
  assert.equal(run('draft', ...base, '--data', data).code, 0);
  assert.equal((await store.drafts()).length, 1);
  const unnamed = run('publish', ...base, '--data', data, '--id', '2026-12');
  assert.equal(unnamed.code, 1);
  assert.match(unnamed.text, /--approved-by/);
  // What is published is what was reviewed as the draft.
  await save({ ...issue, cover: { ...issue.cover, claim: 'Changed after review.' } });
  const changed = run('publish', ...base, '--data', data, '--id', '2026-12', '--approved-by', 'Editor');
  assert.equal(changed.code, 1);
  assert.match(changed.text, /differs from the draft/);
  assert.equal(await store.read('2026-12'), null);
  await save(issue);
  assert.equal(run('publish', ...base, '--data', data, '--id', '2026-12', '--approved-by', 'Editor').code, 0);
  assert.equal((await store.read('2026-12')).approvedBy, 'Editor');
  assert.equal(run('withdraw-figure', '--data', data, '--id', '2026-12', '--figure', FIGURE_SHA, '--note', 'Rights').code, 0);
  assert.equal((await store.read('2026-12')).figures.F1.withdrawn, true);
  await assert.rejects(fs.stat(path.join(folder, 'magazine')));
}));

test('an issue with a wrong number is refused and nothing is written', () => using(async ({ base, data, issue, save }) => {
  issue.sections[4].blocks[0].content[0].text = 'The authors report 31.9 dB for Harbor';
  await save(issue);
  const checked = run('check', ...base);
  assert.equal(checked.code, 1);
  assert.match(checked.text, /sections\[4\]\.blocks\[0\]\s+NUMBER_WITHOUT_EVIDENCE/);
  assert.equal(run('draft', ...base, '--data', data).code, 1);
  assert.deepEqual(await fs.readdir(data), []);
}));

test('a missing option or unknown command is an error, never a guess', () => using(async ({ base, weekly }) => {
  assert.match(run('draft', ...base).text, /--data/);
  assert.equal(run('draft', ...base).code, 1);
  assert.match(run('check', '--weekly', weekly).text, /--issue/);
  assert.equal(run('print').code, 1);
  assert.match(run().text, /Usage/);
}));
