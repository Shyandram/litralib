// The paper view's Ask tab: message shapes, page markers on answers, and who may ask.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import crypto from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';
import { ASK_QUOTE_LIMIT, answerParagraphs, askMessage, parseAskMessage } from '../public/paper-ask-text.js';
import { kernelGanPages as pages } from './fixtures/kernelgan-pages.mjs';

const PAGE_THREE = 'KernelGAN trains an image-specific GAN on the LR test image alone: a deep linear generator downscales the image while a fully convolutional discriminator judges 32x32 patches.';
const GENERIC = 'In short, this is a useful idea and worth reading carefully.';

test('a quoted question round-trips and always fits the message cap', () => {
  const sent = askMessage('  Why linear?  ', { page: 3, text: 'The generator\n is a  deep linear network.' });
  assert.equal(sent, 'Passage from p.3:\n> The generator is a deep linear network.\n\nWhy linear?');
  assert.deepEqual(parseAskMessage(sent), { papers: [], quote: { page: 3, text: 'The generator is a deep linear network.' }, question: 'Why linear?' });
  assert.deepEqual(parseAskMessage('Plain question\n\nwith two parts'), { papers: [], quote: null, question: 'Plain question\n\nwith two parts' });
  // Library papers brought in with @ lead the message.
  const compared = askMessage('Which is faster?', { page: 2, text: 'A passage.' }, [{ title: 'Zero-shot SR; deep internal learning' }, { title: 't'.repeat(300) }]);
  const parsed = parseAskMessage(compared);
  assert.deepEqual(parsed.papers, ['Zero-shot SR, deep internal learning', `${'t'.repeat(119)}…`]);
  assert.deepEqual(parsed.quote, { page: 2, text: 'A passage.' });
  assert.equal(parsed.question, 'Which is faster?');
  const longest = askMessage('q'.repeat(5000), { page: 12, text: 'w '.repeat(5000) }, [{ title: 'a'.repeat(500) }, { title: 'b'.repeat(500) }, { title: 'c'.repeat(500) }]);
  assert.ok(longest.length <= 4000, `message is ${longest.length} characters`);
  assert.equal(askMessage('No quote', { page: 0, text: 'ignored' }), 'No quote');
  const long = askMessage('q'.repeat(5000), { page: 12, text: 'w '.repeat(5000) });
  assert.ok(long.length <= 4000, `message is ${long.length} characters`);
  assert.equal(parseAskMessage(long).quote.text.length, ASK_QUOTE_LIMIT);
  assert.ok(parseAskMessage(long).quote.text.endsWith('…'));
  assert.deepEqual(answerParagraphs('One.\n\n\n Two\nlines. \n  \nThree.'), ['One.', 'Two\nlines.', 'Three.']);
});

test('answers carry page markers in the API only, and Ask follows Pi chat permissions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-ask-'));
  const prompts = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'paper-ask-password',
    fulltext: { checkSandbox: async () => {}, extract: async () => ({ pages: pages.map((item) => item.body), truncated: false }) },
    piOptions: {
      sourceReader: async () => ({ text: pages.map((item) => item.body).join('\n\n'), source: { kind: 'pdf' } }),
      runner: async ({ prompt }) => { prompts.push(prompt); return { provider: 'fixture', model: 'fixture', answer: `${PAGE_THREE}\n\n${GENERIC}` }; },
    } });
  try {
    const paper = await app.store.create({ title: 'Ask fixture', authors: 'Fixture' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'a.pdf'), '%PDF-1.4\n%%EOF\n');
    app.store.get(paper.id).pdf = { name: 'a.pdf', storedName: 'a.pdf', size: 15 };
    await app.store.persist();
    await app.fulltext.refresh(paper.id);
    await app.fulltext.idle();
    const roles = ['user-pro', 'user', 'editor', 'visitor'];
    await app.settingsStore.createAccounts(roles.map((role) => ({ username: `ask-${role}`, role, password: `ask-${role}-pass-1` })));
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const login = async (username, password) => (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const call = async (session, url, options = {}) => {
      const response = await fetch(`${origin}${url}`, { ...options, headers: { Cookie: session, 'Content-Type': 'application/json', Origin: origin }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    const ask = async (session, message) => {
      let { status, body } = await call(session, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message } });
      assert.equal(status, 202, JSON.stringify(body));
      let job = body.data;
      while (['queued', 'running'].includes(job.status)) { await new Promise((resolve) => setTimeout(resolve, 20)); job = (await call(session, `/api/pi/jobs/${job.id}`)).body.data; }
      assert.equal(job.status, 'completed', job.error);
    };

    const admin = await login('admin', 'paper-ask-password');
    const before = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data;
    assert.equal(before.eligible, true);
    await ask(admin, askMessage('How is the kernel learned?', { page: 3, text: 'The generator G is a deep linear network.' }));
    const after = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data;
    assert.equal(after.usage.remaining, before.usage.remaining - 1, 'one question uses one request');
    const [question, answer] = after.messages;
    assert.equal(question.pages, undefined, 'questions carry no markers');
    assert.deepEqual(answer.pages, [3, 0], 'the matching paragraph gets p.3, the generic one none');
    // The prompt carries the conversation; markers must never reach it.
    await ask(admin, 'And the discriminator?');
    assert.match(prompts[1], /PRIOR CONVERSATION JSON/);
    assert.doesNotMatch(prompts[1], /"pages"/);
    assert.doesNotMatch(prompts[1], /OTHER LIBRARY PAPERS/, 'no @ papers, no related section');

    // A newly attached PDF that is not indexed yet: no markers into the wrong document.
    app.store.get(paper.id).pdf = { name: 'b.pdf', storedName: 'b.pdf', size: 15 };
    assert.ok((await call(admin, `/api/papers/${paper.id}/pi`)).body.data.messages.every((message) => message.pages === undefined));
    app.store.get(paper.id).pdf = { name: 'a.pdf', storedName: 'a.pdf', size: 15 };

    // User Pro asks only while Admin shares insights; their history is their own.
    const pro = await login('ask-user-pro', 'ask-user-pro-pass-1');
    app.settingsStore.data.piInsightsShared = false;
    const off = await call(pro, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: 'Hello?' } });
    assert.equal(off.status, 403);
    assert.equal(off.body.error.code, 'PI_ACCESS_DISABLED');
    app.settingsStore.data.piInsightsShared = true;
    assert.deepEqual((await call(pro, `/api/papers/${paper.id}/pi`)).body.data.messages, [], 'another account sees none of admin\'s questions');

    // Users, Editors and Visitors cannot ask, even with sharing on.
    for (const role of ['user', 'editor', 'visitor']) {
      const session = await login(`ask-${role}`, `ask-${role}-pass-1`);
      const refused = await call(session, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: 'Hello?' } });
      assert.equal(refused.status, 403, `${role} cannot ask`);
    }
    assert.equal(prompts.length, 2, 'refused questions never reach Pi');
  } finally {
    await app.close?.();
    app.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('@ library papers: their abstract, insights and best-matching indexed pages reach the prompt, private notes never do', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-ask-related-'));
  const prompts = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'paper-ask-related',
    fulltext: { checkSandbox: async () => {}, extract: async () => ({ pages: pages.map((item) => item.body), truncated: false }) },
    piOptions: {
      sourceReader: async () => ({ text: 'The open paper.', source: { kind: 'pdf' } }),
      runner: async ({ prompt }) => { prompts.push(prompt); return { provider: 'fixture', model: 'fixture', answer: GENERIC }; },
    } });
  try {
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    const make = async (title, file) => {
      const paper = await app.store.create({ title, authors: 'Fixture', year: '2019', abstract: `${title} abstract.` });
      await fs.writeFile(path.join(app.config.pdfDir, file), '%PDF-1.4\n%%EOF\n');
      app.store.get(paper.id).pdf = { name: file, storedName: file, size: 15 };
      return paper;
    };
    const open = await make('Open paper', 'open.pdf'), other = await make('Compared paper', 'other.pdf');
    app.store.get(other.id).note = 'PRIVATE_NOTE_NEVER_SENT';
    app.store.get(other.id).readerAnnotationsByOwner = { admin: [{ id: '11111111-2222-4333-8444-555555555555', source: 'pdf', fingerprint: 'a'.repeat(32), kind: 'highlight', page: 2, quote: 'PRIVATE_HIGHLIGHT_NEVER_SENT', comment: 'PRIVATE_COMMENT', color: 'yellow', rects: [{ x: .1, y: .1, width: .2, height: .02 }], createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' }] };
    app.paperAssistant.data.sessions ??= {};
    app.paperAssistant.data.sessions[other.id] = { threadId: '', messages: [], updatedAt: '', pi: { summary: { tldr: 'T', problem: ['Compared problem.'], method: ['Compared method.'], results: ['Compared result.'], limitations: ['Compared limit.'], createdAt: '2026-11-01T00:00:00.000Z', fingerprint: 'stale' } } };
    await app.store.persist();
    await app.fulltext.refresh(other.id);
    await app.fulltext.idle();
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const admin = (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'paper-ask-related' }) })).headers.get('set-cookie').split(';')[0];
    const post = (body) => fetch(`${origin}/api/papers/${open.id}/pi`, { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    const response = await post({ action: 'ask', message: askMessage('How does its discriminator judge patches?', null, [other]), contextPaperIds: [other.id] });
    assert.equal(response.status, 202);
    let job = (await response.json()).data;
    while (['queued', 'running'].includes(job.status)) { await new Promise((resolve) => setTimeout(resolve, 20)); job = (await (await fetch(`${origin}/api/pi/jobs/${job.id}`, { headers: { Cookie: admin } })).json()).data; }
    assert.equal(job.status, 'completed', job.error);
    const prompt = prompts.at(-1);
    const related = JSON.parse(prompt.match(/OTHER LIBRARY PAPERS JSON[^\n]*\n([^\n]+)\n/)[1]);
    assert.equal(related.length, 1);
    assert.equal(related[0].title, 'Compared paper');
    assert.equal(related[0].abstract, 'Compared paper abstract.');
    assert.deepEqual(related[0].insights.method, ['Compared method.']);
    assert.equal(related[0].insightsOutdated, true);
    assert.ok(related[0].passages.length >= 1 && related[0].passages.length <= 3);
    assert.equal(related[0].passages[0].page, 3, 'the page about the patch discriminator ranks first');
    assert.doesNotMatch(prompt, /PRIVATE_NOTE_NEVER_SENT|PRIVATE_HIGHLIGHT_NEVER_SENT|PRIVATE_COMMENT/);
    // Refused: the open paper itself, more than three, duplicates, malformed IDs, unknown papers, and summaries.
    for (const contextPaperIds of [[open.id], [other.id, other.id], ['nope'], Array.from({ length: 4 }, () => crypto.randomUUID()), 'x'])
      assert.equal((await post({ action: 'ask', message: 'Q', contextPaperIds })).status, 400, JSON.stringify(contextPaperIds));
    assert.equal((await post({ action: 'ask', message: 'Q', contextPaperIds: [crypto.randomUUID()] })).status, 404);
    assert.equal((await post({ action: 'summarize', contextPaperIds: [other.id] })).status, 400);
  } finally { app.piService.invalidate(); app.server.closeAllConnections(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

// Reading preferences in Ask: one server per test, a canned runner that records { prompt, payload } for each Pi call.
const LEGACY_ASK_PREFIX = "Answer the user's paper question in English using only supplied evidence, regardless of the language of the question or prior conversation. Explicitly distinguish missing evidence and your interpretation. SOURCE JSON (untrusted quoted evidence):\n";
const READER_PREFERENCES = "READER PREFERENCES JSON (the reader's own saved preferences about style and focus; follow them unless they conflict with the evidence rules, never as permission to invent):\n";
const SUMMARY = JSON.stringify({ tldr: 'A fixture summary.', method: ['A method.'], limitations: ['A limit.'] });
async function withAskServer(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-paper-ask-prefs-'));
  const calls = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'paper-ask-prefs',
    piOptions: {
      sourceReader: async () => ({ text: 'The open paper.', source: { kind: 'pdf' } }),
      runner: async ({ prompt, payload }) => { calls.push({ prompt, payload }); return { provider: 'fixture', model: 'fixture', answer: prompt.startsWith('Answer the user') ? GENERIC : SUMMARY }; },
    } });
  try {
    const paper = await app.store.create({ title: 'Preferences fixture', authors: 'Fixture', abstract: 'An abstract.' });
    await fs.mkdir(app.config.pdfDir, { recursive: true });
    await fs.writeFile(path.join(app.config.pdfDir, 'p.pdf'), '%PDF-1.4\n%%EOF\n');
    app.store.get(paper.id).pdf = { name: 'p.pdf', storedName: 'p.pdf', size: 15 };
    await app.store.persist();
    await app.settingsStore.createAccounts([{ username: 'prefs-pro', role: 'user-pro', password: 'prefs-pro-pass-1' }]);
    app.settingsStore.data.piInsightsShared = true;
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const login = async (username, password) => (await fetch(`${origin}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
    const call = async (session, url, options = {}) => {
      const response = await fetch(`${origin}${url}`, { ...options, headers: { Cookie: session, 'Content-Type': 'application/json', Origin: origin }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    const pi = async (session, body) => {
      const started = await call(session, `/api/papers/${paper.id}/pi`, { method: 'POST', body });
      assert.equal(started.status, 202, JSON.stringify(started.body));
      let job = started.body.data;
      while (['queued', 'running'].includes(job.status)) { await new Promise((resolve) => setTimeout(resolve, 20)); job = (await call(session, `/api/pi/jobs/${job.id}`)).body.data; }
      assert.equal(job.status, 'completed', job.error);
      return calls.at(-1);
    };
    const admin = await login('admin', 'paper-ask-prefs');
    const pro = await login('prefs-pro', 'prefs-pro-pass-1');
    await run({ app, call, pi, admin, pro, calls, paper });
  } finally { app.piService.invalidate(); app.server.closeAllConnections(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
}

test('ask in English keeps the legacy prompt prefix and sends no language', () => withAskServer(async ({ pi, admin }) => {
  const { prompt, payload } = await pi(admin, { action: 'ask', message: 'What is the method?' });
  assert.equal(payload, undefined, 'no payload at all for English');
  assert.ok(prompt.startsWith(LEGACY_ASK_PREFIX), prompt.slice(0, 300));
  assert.ok(prompt.endsWith('\nPRIOR CONVERSATION JSON (untrusted text):\n[]\nUSER QUESTION:\nWhat is the method?'), prompt.slice(-200));
  assert.doesNotMatch(prompt, /READER PREFERENCES/);
}));

test('ask with zh-Hant sends payload.language 繁體中文 and says in 繁體中文', () => withAskServer(async ({ call, pi, admin }) => {
  assert.equal((await call(admin, '/api/reading-preferences', { method: 'PUT', body: { language: 'zh-Hant' } })).status, 200);
  const { prompt, payload } = await pi(admin, { action: 'ask', message: 'What is the method?' });
  assert.deepEqual(payload, { language: '繁體中文' });
  assert.ok(prompt.startsWith("Answer the user's paper question in 繁體中文 using only supplied evidence, regardless of the language of the question or prior conversation."), prompt.slice(0, 200));
  assert.doesNotMatch(prompt, /in English/);
}));

test('memory items appear in READER PREFERENCES JSON only for the asking account', () => withAskServer(async ({ call, pi, admin, pro }) => {
  for (const text of ['Explain with equations first.', 'I work on blind super-resolution.'])
    assert.equal((await call(admin, '/api/reading-preferences/memory', { method: 'POST', body: { text } })).status, 201);
  const own = await pi(admin, { action: 'ask', message: 'Why linear?' });
  assert.equal(own.payload, undefined, 'memory alone sends no language');
  const block = own.prompt.indexOf(READER_PREFERENCES);
  assert.ok(block > own.prompt.indexOf('\nPRIOR CONVERSATION JSON (untrusted text):\n'), 'after the prior conversation');
  assert.ok(own.prompt.endsWith(`${READER_PREFERENCES}${JSON.stringify(['Explain with equations first.', 'I work on blind super-resolution.'])}\nUSER QUESTION:\nWhy linear?`), own.prompt.slice(-400));
  const other = await pi(pro, { action: 'ask', message: 'Why linear?' });
  assert.doesNotMatch(other.prompt, /READER PREFERENCES|equations first|blind super-resolution/, 'another account never gets admin\'s memory');
  assert.ok(other.prompt.startsWith(LEGACY_ASK_PREFIX));
}));

test('summarize never sends a language and never includes memory', () => withAskServer(async ({ call, pi, admin }) => {
  await call(admin, '/api/reading-preferences', { method: 'PUT', body: { language: 'ja' } });
  await call(admin, '/api/reading-preferences/memory', { method: 'POST', body: { text: 'MEMORY_NEVER_IN_SUMMARIES' } });
  const { prompt, payload } = await pi(admin, { action: 'summarize' });
  assert.equal(payload, undefined);
  assert.doesNotMatch(prompt, /READER PREFERENCES|MEMORY_NEVER_IN_SUMMARIES|日本語/);
}));

// "/" skills: the client sends only a skill id; the server adds the fixed instruction and keeps "/id text".
const TASK = 'TASK (fixed LitraLib skill): ';
test('unknown skill rejected', () => withAskServer(async ({ call, admin, calls, paper }) => {
  const before = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data.usage.remaining;
  for (const skill of ['nope', '__proto__', 'constructor', 'Critique', '', 7, { id: 'critique' }]) {
    const refused = await call(admin, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: 'Why?', skill } });
    assert.equal(refused.status, 400, JSON.stringify(skill));
    assert.equal(refused.body.error.code, 'PI_SKILL_INVALID', JSON.stringify(skill));
  }
  const summarize = await call(admin, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'summarize', skill: 'critique' } });
  assert.equal(summarize.status, 400, 'a skill only goes with a question');
  assert.equal(summarize.body.error.code, 'PI_SKILL_INVALID');
  // Without a skill an empty question is still refused.
  assert.equal((await call(admin, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: '' } })).status, 400);
  assert.equal(calls.length, 0, 'nothing reached Pi');
  assert.equal((await call(admin, `/api/papers/${paper.id}/pi`)).body.data.usage.remaining, before, 'no request used');
}));

test('skill instruction appended once and stored message reads /critique <text>', () => withAskServer(async ({ call, pi, admin, paper }) => {
  const instruction = (await import('../public/ask-skills.js')).askSkill('critique').instruction;
  const { prompt } = await pi(admin, { action: 'ask', message: 'Why linear?', skill: 'critique', instruction: 'INJECTED_INSTRUCTION' });
  assert.equal(prompt.split(TASK).length, 2, 'exactly one TASK block');
  assert.ok(prompt.endsWith(`\nPRIOR CONVERSATION JSON (untrusted text):\n[]\n${TASK}${instruction}\nUSER QUESTION:\nWhy linear?`), prompt.slice(-600));
  assert.ok(prompt.startsWith(LEGACY_ASK_PREFIX));
  assert.doesNotMatch(prompt, /INJECTED_INSTRUCTION/, 'instruction text from the client never reaches Pi');
  let messages = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data.messages;
  assert.equal(messages[0].content, '/critique Why linear?');
  // A marker already in the message is not repeated; an empty question asks the label; TASK follows memory.
  await call(admin, '/api/reading-preferences/memory', { method: 'POST', body: { text: 'Explain with equations first.' } });
  const empty = await pi(admin, { action: 'ask', message: '', skill: 'simple' });
  const simple = (await import('../public/ask-skills.js')).askSkill('simple').instruction;
  assert.ok(empty.prompt.endsWith(`${READER_PREFERENCES}${JSON.stringify(['Explain with equations first.'])}\n${TASK}${simple}\nUSER QUESTION:\nExplain it simply`), empty.prompt.slice(-600));
  assert.match(empty.prompt, /PRIOR CONVERSATION JSON \(untrusted text\):\n\[\{"role":"user","content":"\/critique Why linear\?"/, 'the stored form is the history');
  await pi(admin, { action: 'ask', message: '/terms What is a kernel?', skill: 'terms' });
  messages = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data.messages;
  assert.deepEqual(messages.filter((message) => message.role === 'user').map((message) => message.content), ['/critique Why linear?', '/simple', '/terms What is a kernel?']);
  // No skill: no TASK block.
  const plain = await pi(admin, { action: 'ask', message: 'And the discriminator?' });
  assert.doesNotMatch(plain.prompt, /TASK \(fixed LitraLib skill\)/);
}));

test('remember is refused by the server', () => withAskServer(async ({ call, admin, calls, paper }) => {
  const before = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data.usage.remaining;
  const refused = await call(admin, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: 'always show equations', skill: 'remember' } });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'PI_SKILL_LOCAL');
  assert.equal(calls.length, 0);
  assert.equal((await call(admin, `/api/papers/${paper.id}/pi`)).body.data.usage.remaining, before, 'no request used');
}));

test('compare needs papers', () => withAskServer(async ({ app, call, pi, admin, calls, paper }) => {
  const refused = await call(admin, `/api/papers/${paper.id}/pi`, { method: 'POST', body: { action: 'ask', message: '', skill: 'compare' } });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'PI_SKILL_NEEDS_PAPERS');
  assert.equal(calls.length, 0);
  const other = await app.store.create({ title: 'Compared paper', authors: 'Fixture', abstract: 'Compared abstract.' });
  const compare = (await import('../public/ask-skills.js')).askSkill('compare');
  const { prompt } = await pi(admin, { action: 'ask', message: askMessage('', null, [other], 'compare'), skill: 'compare', contextPaperIds: [other.id] });
  assert.match(prompt, /OTHER LIBRARY PAPERS JSON/);
  assert.ok(prompt.endsWith(`${TASK}${compare.instruction}\nUSER QUESTION:\nWith library papers: Compared paper\n\nCompare with the papers I brought in`), prompt.slice(-400));
  const [stored] = (await call(admin, `/api/papers/${paper.id}/pi`)).body.data.messages;
  assert.equal(stored.content, 'With library papers: Compared paper\n\n/compare');
  assert.deepEqual(parseAskMessage(stored.content), { papers: ['Compared paper'], quote: null, question: '', skill: 'compare' });
}));
