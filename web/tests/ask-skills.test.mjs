// The "/" skills of the paper view's Ask tab: the fixed list, how a skill is written into the message, and the
// markdown tables an answer may carry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_SKILLS, askSkill, skillQuestion } from '../public/ask-skills.js';
import { askMessage, parseAskMessage, skillMessages, answerTable } from '../public/paper-ask-text.js';

test('the fixed skills: ids, labels, flags and a short instruction each', () => {
  assert.deepEqual(ASK_SKILLS.map(({ id, label }) => [id, label]), [
    ['critique', 'Critique the limitations'],
    ['lineage', 'Map the lineage of prior work, as a table'],
    ['gaps', 'Lay out the key gaps in a table'],
    ['simple', 'Explain it simply'],
    ['terms', 'Explain the hard terms'],
    ['reproduce', "What I'd need to reproduce it"],
    ['compare', 'Compare with the papers I brought in'],
    ['remember', 'Remember a preference'],
  ]);
  assert.deepEqual(ASK_SKILLS.filter((skill) => skill.needsPapers).map((skill) => skill.id), ['compare']);
  assert.deepEqual(ASK_SKILLS.filter((skill) => skill.local).map((skill) => skill.id), ['remember']);
  for (const skill of ASK_SKILLS.filter((item) => !item.local)) assert.ok(skill.instruction.length > 40 && skill.instruction.length < 400, skill.id);
  for (const id of ['lineage', 'gaps']) assert.match(askSkill(id).instruction, /markdown table[\s\S]*\[p\.N\]/);
  assert.match(askSkill('lineage').instruction, /only as the paper itself names it/);
  assert.ok(Object.isFrozen(ASK_SKILLS) && Object.isFrozen(ASK_SKILLS[0]));
});

test('askSkill knows only the listed ids; skillQuestion falls back to the label', () => {
  assert.equal(askSkill('critique').label, 'Critique the limitations');
  for (const id of ['nope', '__proto__', 'constructor', 'toString', '', 'Critique', 7, null, undefined, {}]) assert.equal(askSkill(id), null, String(id));
  assert.equal(skillQuestion(askSkill('critique'), '  Why linear?  '), 'Why linear?');
  assert.equal(skillQuestion(askSkill('critique'), '   '), 'Critique the limitations');
});

test('a skill leads the question and round-trips with @ papers and a quote', () => {
  assert.equal(askMessage('  Why linear? ', null, [], 'critique'), '/critique Why linear?');
  assert.equal(askMessage('', null, [], 'critique'), '/critique');
  assert.deepEqual(parseAskMessage('/critique Why linear?'), { papers: [], quote: null, question: 'Why linear?', skill: 'critique' });
  assert.deepEqual(parseAskMessage('/critique'), { papers: [], quote: null, question: '', skill: 'critique' });
  const full = askMessage('', { page: 2, text: 'A passage.' }, [{ title: 'Other paper' }], 'compare');
  assert.equal(full, 'With library papers: Other paper\n\nPassage from p.2:\n> A passage.\n\n/compare');
  assert.deepEqual(parseAskMessage(full), { papers: ['Other paper'], quote: { page: 2, text: 'A passage.' }, question: '', skill: 'compare' });
  // An unknown "/word" is just text.
  assert.deepEqual(parseAskMessage('/etc/hosts is a file'), { papers: [], quote: null, question: '/etc/hosts is a file' });
  assert.deepEqual(parseAskMessage('/nope'), { papers: [], quote: null, question: '/nope' });
});

test('skillMessages: the stored "/id text" and the question Pi answers', () => {
  const critique = askSkill('critique');
  assert.deepEqual(skillMessages('Why linear?', critique), { stored: '/critique Why linear?', question: 'Why linear?' });
  assert.deepEqual(skillMessages('/critique Why linear?', critique), { stored: '/critique Why linear?', question: 'Why linear?' }, 'the marker is not repeated');
  assert.deepEqual(skillMessages('', critique), { stored: '/critique', question: 'Critique the limitations' });
  assert.deepEqual(skillMessages('/critique', critique), { stored: '/critique', question: 'Critique the limitations' });
  // Another skill's marker is the reader's text.
  assert.deepEqual(skillMessages('/simple Why?', critique), { stored: '/critique /simple Why?', question: '/simple Why?' });
  const lead = 'With library papers: Other paper\n\nPassage from p.2:\n> A passage.\n\n';
  assert.deepEqual(skillMessages(`${lead}/compare`, askSkill('compare')), { stored: `${lead}/compare`, question: `${lead}Compare with the papers I brought in` });
  assert.deepEqual(skillMessages(`${lead}Which is faster?`, askSkill('compare')), { stored: `${lead}/compare Which is faster?`, question: `${lead}Which is faster?` });
  assert.ok(askMessage('q'.repeat(5000), { page: 12, text: 'w '.repeat(5000) }, [{ title: 'a'.repeat(500) }, { title: 'b'.repeat(500) }, { title: 'c'.repeat(500) }], 'reproduce').length <= 4000);
});

test('answerTable finds a markdown table and the text around it', () => {
  assert.equal(answerTable('No table here.\n| just a pipe'), null);
  assert.deepEqual(answerTable('| Work | Page |\n|---|:---:|\n| ZSSR \\| internal | [p.2] |\n| Short |'), { before: '', headers: ['Work', 'Page'], rows: [['ZSSR | internal', '[p.2]'], ['Short', '']], after: '' });
  assert.deepEqual(answerTable('Prior work:\n|A|B|\n|---|---|\n|1|2|\nThat is all.'), { before: 'Prior work:', headers: ['A', 'B'], rows: [['1', '2']], after: 'That is all.' });
  assert.deepEqual(answerTable('  | A | B |  \n  | --- | :---: |  \n| 1 | 2 |'), { before: '', headers: ['A', 'B'], rows: [['1', '2']], after: '' }, 'spaces around the rule');
  assert.deepEqual(answerTable('| A |\n---\n| 1 |').headers, ['A'], 'a rule without pipes');
  assert.equal(answerTable('| A | B |\n| -- | --- |'), null, 'two dashes are not a rule');
});

test('answerTable handles a 40,000-character whitespace line in under 50 ms', () => {
  for (const line of [' '.repeat(40000), `|${' '.repeat(40000)}x`, `| ---${' '.repeat(40000)}x`]) {
    const started = performance.now();
    assert.equal(answerTable(`| A | B |\n${line}`), null);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)} ms`);
  }
});
