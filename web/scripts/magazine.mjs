// Magazine commands for an issue folder: issue.json, index.json, figures/<sha256>.jpg, sources/<ref>.pdf and
// sources/<ref>.abstract.txt. See docs/magazine.md. Nothing has a default place: a missing option is an error.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { checkIssue, pdfPages } from '../src/magazine-check.mjs';
import { validateIndex, validateIssue } from '../src/magazine-format.mjs';
import { MagazineStore } from '../src/magazine-store.mjs';

const USAGE = `Usage:
  node scripts/magazine.mjs check   --issue <dir> --weekly <dir>
  node scripts/magazine.mjs draft   --issue <dir> --weekly <dir> --data <data dir>
  node scripts/magazine.mjs publish --issue <dir> --weekly <dir> --data <data dir> --id YYYY-MM --approved-by "<name>" [--note "<text>"]
  node scripts/magazine.mjs withdraw-figure --data <data dir> --id YYYY-MM --figure <sha256> --note "<text>"`;
const NEEDS = { check: ['issue', 'weekly'], draft: ['issue', 'weekly', 'data'], publish: ['issue', 'weekly', 'data', 'id', 'approved-by'], 'withdraw-figure': ['data', 'id', 'figure', 'note'] };
const absent = (error) => { if (error.code === 'ENOENT') return null; throw error; };

async function weeklyPapers(dir, window) {
  const papers = new Map(), from = Date.parse(window.from), to = Date.parse(window.to);
  for (const name of (await fs.readdir(dir)).filter((item) => /^\d{4}-W\d{2}\.json$/.test(item)).sort()) {
    for (const paper of JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')).papers) {
      const at = Date.parse(paper.published);
      if (at >= from && at < to && paper.topic !== 'none') papers.set(paper.arxiv, paper);
    }
  }
  return [...papers.values()];
}
// total | topic:<id> | topic:<id>/subtask:<name>; the index also has type:<source type>.
function counter(method) {
  const [, topic, subtask] = /^topic:([a-z0-9-]+)(?:\/subtask:(.+))?$/.exec(method) ?? [];
  const type = /^type:([a-z]+)$/.exec(method)?.[1];
  if (method === 'total') return () => true;
  if (topic) return (paper) => (paper.topic ?? paper.topicId) === topic && (!subtask || paper.subtask === subtask);
  return type ? (paper) => paper.sourceType === type : null;
}

async function load(options) {
  const read = async (name) => JSON.parse(await fs.readFile(path.join(options.issue, name), 'utf8'));
  const issue = validateIssue(await read('issue.json')), index = validateIndex(await read('index.json'));
  const source = (name) => path.join(options.issue, 'sources', name);
  const papers = await weeklyPapers(options.weekly, issue.window);
  const figure = (sha256) => fs.readFile(path.join(options.issue, 'figures', `${sha256}.jpg`)).catch(absent);
  const result = await checkIssue(issue, {
    loadPages: async (ref) => {
      const bytes = await fs.readFile(source(`${ref}.pdf`)).catch(absent);
      return bytes && { pages: await pdfPages(source(`${ref}.pdf`)), sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    },
    loadAbstract: (ref) => fs.readFile(source(`${ref}.abstract.txt`), 'utf8').catch(absent),
    loadCount: async (item) => { const test = counter(item.method); return test && (item.source === 'index' ? index.papers : papers).filter(test).length; },
    hasFigure: async (sha256) => Boolean(await figure(sha256)),
  });
  for (const problem of result.problems) console.error(`${problem.path}  ${problem.code}  ${problem.message}`);
  if (!result.ok) throw new Error(`${issue.id}: ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}. Nothing was written.`);
  console.log(`${issue.id}: ${result.checked.quotes} quotes and ${result.checked.numbers} numbers checked, no problems. Numbers written as words are not checked.`);
  return { issue, index, figure };
}

async function main() {
  const { values: options, positionals: [command, ...rest] } = parseArgs({ allowPositionals: true, options: Object.fromEntries([...new Set(Object.values(NEEDS).flat())].map((name) => [name, { type: 'string' }])) });
  if (!Object.hasOwn(NEEDS, command ?? '') || rest.length) throw new Error(USAGE);
  const missing = NEEDS[command].filter((name) => !options[name]?.trim());
  if (missing.length) throw new Error(`Missing ${missing.map((name) => `--${name}`).join(', ')}.\n${USAGE}`);
  const store = options.data && new MagazineStore({ dir: path.join(options.data, 'magazine') });
  if (command === 'withdraw-figure') { await store.withdrawFigure(options.id, options.figure, options.note); console.log(`${options.id}: figure withdrawn from every revision.`); return; }
  const { issue, index, figure } = await load(options);
  if (command === 'draft') {
    const figures = new Map();
    for (const { sha256, withdrawn } of Object.values(issue.figures)) if (!withdrawn) figures.set(sha256, await figure(sha256));
    await store.saveDraft(issue, index, figures);
    console.log(`${issue.id}: draft saved.`);
  }
  if (command === 'publish') {
    if (issue.id !== options.id) throw new Error(`--id is ${options.id}, but the folder holds ${issue.id}.`);
    const same = isDeepStrictEqual(await store.read(issue.id, { draft: true }), { ...issue, revision: 0, publishedAt: '', approvedBy: '', corrections: [] }) && isDeepStrictEqual(await store.index(issue.id, { draft: true }), index);
    if (!same) throw new Error('The issue folder differs from the draft that was reviewed. Save the draft again and review it.');
    const published = await store.publish(issue.id, { approvedBy: options['approved-by'], note: options.note });
    console.log(`${published.id}: revision ${published.revision} published, approved by ${published.approvedBy}.`);
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
