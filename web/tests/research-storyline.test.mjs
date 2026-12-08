// The storyline is worked out from a research map every time it is shown: paper-order sections, each node type in its
// group, evidence under the Challenge or Claim it informs, order by connection then position then insertion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { researchStoryline } from '../public/research-storyline.js';

const node = (id, type, extra = {}) => ({ id, type, label: 'L-' + id, details: '', interpretation: '', origin: 'user', ...extra });
const finding = (id, paperId = 'p1', extra = {}) => ({ id, subquestionId: '', position: 'supports', note: 'note ' + id, evidence: { paperId, field: 'abstract', index: 0, kind: 'abstract', quote: 'quote ' + id, version: 'v', state: 'current', source: { title: 'Paper ' + paperId } }, ...extra });
const edge = (source, target) => ({ id: 'e-' + source + '-' + target, source, target, relation: 'supports' });
const map = (over = {}, canvas = {}) => ({ question: 'Why?', subquestions: [], findings: [], paperIds: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [], edges: [], layout: {}, ...canvas }, ...over });
const group = (story, section, id) => story.sections.find((s) => s.id === section).groups.find((g) => g.id === id);
const ids = (g) => g.items.map((i) => i.id);

test('sections and groups come in paper order, each node type in its group', () => {
  const story = researchStoryline(map({ subquestions: [{ id: 'sq1', text: 'Sub?' }], answer: 'Because.', nextSteps: 'Check.' }, { nodes: [
    node('n1', 'next'), node('a1', 'answer'), node('x1', 'experiment', { experimentStatus: 'planned' }), node('s1', 'statement'), node('i1', 'idea'),
    node('c1', 'claim'), node('q1', 'question'), node('ch1', 'challenge'), node('m1', 'motivation', { details: 'D', interpretation: 'I', origin: 'agent', agentName: 'Codex' }), node('t1', 'note'),
  ] }));
  assert.deepEqual(story.sections.map((s) => [s.id, s.title]), [['introduction', 'Introduction'], ['related', 'Related work'], ['approach', 'Approach'], ['experiments', 'Experiments'], ['conclusion', 'Conclusion']]);
  assert.deepEqual(story.sections.map((s) => s.groups.map((g) => g.id)), [['motivations', 'challenges', 'question', 'claims'], [], ['ideas', 'statements'], ['experiments'], ['answer', 'next']]);
  assert.deepEqual(ids(group(story, 'introduction', 'motivations')), ['m1']);
  assert.deepEqual(group(story, 'introduction', 'motivations').items[0], { id: 'm1', type: 'motivation', label: 'L-m1', text: 'D', interpretation: 'I', experimentStatus: '', origin: 'agent', agentName: 'Codex', position: '', paperId: '', state: '' });
  assert.deepEqual(ids(group(story, 'introduction', 'challenges')), ['ch1']);
  assert.deepEqual(group(story, 'introduction', 'question').items.map((i) => [i.id, i.type, i.label]), [['sq1', 'subquestion', 'Sub?'], ['q1', 'question', 'L-q1']]);
  // On a free canvas the map's name is its title, not a question on the map; a map that keeps the classic layout shows it.
  assert.deepEqual(ids(group(researchStoryline(map({}, { includeLegacy: true, nodes: [node('q1', 'question')] })), 'introduction', 'question')), ['question', 'q1']);
  assert.deepEqual(ids(group(story, 'introduction', 'claims')), ['c1']);
  assert.deepEqual(ids(group(story, 'approach', 'ideas')), ['i1']);
  assert.deepEqual(ids(group(story, 'approach', 'statements')), ['s1']);
  assert.equal(group(story, 'experiments', 'experiments').items[0].experimentStatus, 'planned');
  assert.deepEqual(group(story, 'conclusion', 'answer').items.map((i) => [i.id, i.label, i.text]), [['answer', 'Working answer', 'Because.'], ['a1', 'L-a1', '']]);
  assert.deepEqual(group(story, 'conclusion', 'next').items.map((i) => [i.id, i.label, i.text]), [['next', 'Next check', 'Check.'], ['n1', 'L-n1', '']]);
  assert.deepEqual(story.notes.map((i) => i.id), ['t1']);
  assert.deepEqual(story.sections.flatMap((s) => s.groups).filter((g) => g.items.length).map((g) => g.missing), Array(9).fill(''));
});

test('inside a group: after what connects to it, then top to bottom and left to right, then the order added', () => {
  const nodes = [node('a', 'claim'), node('b', 'claim', { position: { x: 0, y: 500 } }), node('c', 'claim', { position: { x: 300, y: 0 } }), node('d', 'claim', { position: { x: 0, y: 5 } }), node('e', 'claim'), node('f', 'claim', { position: { x: 0, y: 900 } })];
  // Saved layout wins over the node's own position: f moves to the top. b -> d: d waits for b although it sits higher.
  const story = researchStoryline(map({}, { nodes, edges: [edge('b', 'd')], layout: { f: { x: 0, y: -400 } } }));
  assert.deepEqual(ids(group(story, 'introduction', 'claims')), ['f', 'c', 'b', 'd', 'a', 'e']);
});

test('a cycle inside a group keeps every node and ends', () => {
  const story = researchStoryline(map({}, { nodes: [node('a', 'idea'), node('b', 'idea'), node('c', 'idea')], edges: [edge('a', 'b'), edge('b', 'a'), edge('b', 'c')] }));
  assert.deepEqual(ids(group(story, 'approach', 'ideas')), ['a', 'b', 'c']);
});

test('evidence goes under the Challenge or Claim it is connected to or cited by, under both when both apply, else Background', () => {
  const findings = [finding('f1'), finding('f2', 'p2'), finding('f3', 'p3'), finding('f4', 'p4'), finding('f5', 'p5'), finding('f6', 'p6')];
  const nodes = [node('cl', 'claim', { details: 'As shown [evidence f4] and [evidence f1].' }), node('ch', 'challenge'), node('idea', 'idea', { details: '[evidence f6]' })];
  const edges = [edge('f1', 'ch'), edge('ch', 'source:f2'), edge('paper:p3', 'ch'), edge('paper:p9', 'cl'), edge('f5', 'idea')];
  const story = researchStoryline(map({ findings, paperIds: ['p3', 'p8', 'p9'] }, { nodes, edges }), [{ id: 'p8', title: 'Eight' }, { id: 'p9', title: 'Nine' }]);
  const related = story.sections[1];
  assert.deepEqual(related.groups.map((g) => [g.id, g.title, g.pointType]), [['ch', 'L-ch', 'challenge'], ['cl', 'L-cl', 'claim'], ['background', 'Background', '']]);
  assert.deepEqual(ids(related.groups[0]), ['f1', 'f2', 'f3']);
  assert.deepEqual(ids(related.groups[1]), ['f1', 'f4', 'paper:p9']);
  assert.deepEqual(ids(related.groups[2]), ['f5', 'f6', 'paper:p8'], 'a paper with a listed passage is not repeated; one with none appears once');
  assert.deepEqual(related.groups[0].items[0], { id: 'f1', type: 'evidence', label: 'Paper p1', text: 'quote f1', interpretation: 'note f1', experimentStatus: '', origin: 'user', agentName: '', position: 'supports', paperId: 'p1', state: 'current' });
  assert.deepEqual(related.groups[2].items[2], { id: 'paper:p8', type: 'paper', label: 'Eight', text: '', interpretation: '', experimentStatus: '', origin: 'user', agentName: '', position: '', paperId: 'p8', state: '' });
});

test('an empty map says what is missing and offers the type to add', () => {
  const story = researchStoryline(map({ question: '' }));
  const hints = story.sections.flatMap((s) => s.groups).filter((g) => g.missing).map((g) => [g.id, g.addType]);
  assert.deepEqual(hints, [['motivations', 'motivation'], ['challenges', 'challenge'], ['question', 'question'], ['claims', 'claim'], ['ideas', 'idea'], ['experiments', 'experiment'], ['answer', 'answer']]);
  assert.deepEqual(story.sections[1].groups, []);
  assert.ok(story.sections[1].missing);
  assert.deepEqual(story.sections.filter((s) => s.id !== 'related').map((s) => s.missing), ['', '', '', '']);
  for (const g of story.sections.flatMap((s) => s.groups)) assert.deepEqual(g.items, []);
  assert.deepEqual(story.notes, []);
  // An approach with a statement but no idea needs no hint.
  assert.equal(group(researchStoryline(map({}, { nodes: [node('s', 'statement')] })), 'approach', 'ideas').missing, '');
});

test('a map with no canvas still has a storyline, and the input is left as it was', () => {
  const workspace = { question: 'Why?', subquestions: [{ id: 'sq', text: 'Sub?' }], findings: [finding('f1')], paperIds: ['p1'], answer: 'A', nextSteps: '' };
  const before = JSON.stringify(workspace);
  const story = researchStoryline(workspace);
  assert.equal(JSON.stringify(workspace), before);
  assert.deepEqual(ids(group(story, 'introduction', 'question')), ['question', 'sq']);
  assert.deepEqual(ids(group(story, 'related', 'background')), ['f1']);
  assert.deepEqual(ids(group(story, 'conclusion', 'answer')), ['answer']);
  assert.deepEqual(ids(group(story, 'conclusion', 'next')), []);
  const frozen = map({ findings: [finding('f1')] }, { nodes: [node('b', 'claim'), node('a', 'claim')], edges: [edge('a', 'b')] });
  const text = JSON.stringify(frozen);
  researchStoryline(frozen);
  assert.equal(JSON.stringify(frozen), text);
});

test('a map at its limits is worked out quickly', () => {
  const nodes = Array.from({ length: 60 }, (_, i) => node('n' + i, ['claim', 'challenge', 'idea'][i % 3], { details: `[evidence f${i}]`, position: { x: i % 7, y: 60 - i } }));
  const findings = Array.from({ length: 80 }, (_, i) => finding('f' + i, 'p' + (i % 12)));
  const edges = Array.from({ length: 180 }, (_, i) => ({ id: 'e' + i, source: 'n' + (i % 60), target: i % 2 ? 'f' + (i % 80) : 'n' + ((i * 7 + 1) % 60), relation: 'r' }));
  const started = performance.now();
  const story = researchStoryline(map({ findings, paperIds: Array.from({ length: 12 }, (_, i) => 'p' + i) }, { nodes, edges }));
  assert.ok(performance.now() - started < 200);
  assert.equal(story.sections.flatMap((s) => s.id === 'related' ? [] : s.groups).reduce((n, g) => n + g.items.filter((i) => i.id.startsWith('n')).length, 0), 60);
  assert.equal(new Set(story.sections[1].groups.flatMap(ids).filter((id) => id.startsWith('f'))).size, 80);
});

// --- Markdown export in storyline order ---
import { investigationMarkdown } from '../public/research-model.js';
import { legacy, legacyMarkdown } from './fixtures/storyline-legacy.mjs';

test('a map with no canvas exports exactly as before', () => {
  assert.equal(investigationMarkdown(legacy), legacyMarkdown);
});

const written = () => map({
  question: 'Does drought reduce yield?', subquestions: [{ id: 'sq1', text: 'In maize?' }, { id: 'sq2', text: 'In wheat?' }], paperIds: ['p1', 'p9'],
  findings: [legacy.findings[0], legacy.findings[1]], answer: 'Probably [evidence f1].', nextSteps: 'Replicate.',
}, { nodes: [
  node('cl', 'claim', { label: 'Yield *falls* <b>', details: 'Shown in [evidence f1].', origin: 'pi' }),
  node('x', 'experiment', { label: 'Pilot', experimentStatus: 'planned', interpretation: 'Promising', origin: 'agent', agentName: 'Codex' }),
  node('xr', 'experiment', { label: 'Field run' }),
  node('ch', 'challenge', { label: 'Sparse data' }), node('mo', 'motivation', { label: 'Food security', details: 'Why it matters.' }),
  node('id', 'idea', { label: 'Use satellites' }), node('no', 'note', { label: 'Scratch' }), node('an', 'answer', { label: 'Second answer' }),
], edges: [{ id: 'e1', source: 'f1', target: 'ch', relation: 'shows' }, { id: 'e2', source: 'mo', target: 'cl', relation: 'motivates' }] });

test('with a canvas the export follows the storyline', () => {
  const out = investigationMarkdown(written());
  const at = (text) => { const i = out.indexOf(text); assert.ok(i >= 0, 'missing: ' + text); return i; };
  const order = ['# Does drought reduce yield?', '## Introduction', '### Motivation: Food security', '### Challenge: Sparse data', '### Sub-question: In maize?', '### Sub-question: In wheat?',
    '### Claim: Yield \\*falls\\* \\<b\\>', '## Related work', '### Informs the challenge: Sparse data', '### Informs the claim: Yield \\*falls\\* \\<b\\>', '### Background', '## Approach', '### Idea: Use satellites',
    '## Experiments', '### Experiment: Pilot', '### Experiment: Field run', '## Conclusion', '### Working answer', '### Answer: Second answer', '### Next steps', '## Not in the storyline', '### Note: Scratch', '## Explicit relationships'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(!out.includes('<b>'), 'HTML in a label is escaped');
  assert.ok(!out.includes('### Question: Does drought reduce yield?'), 'the title of a free map is not repeated as a question');
});

test('with a canvas the export keeps every fact the old one had', () => {
  const out = investigationMarkdown(written());
  for (const fact of [
    "Private research investigation. Stances and conclusions are the researcher's assessments, not automatically verified claims.",
    'User-created records and interpretations; not independently verified paper excerpts.',
    'Node ID: mo', 'Node ID: cl', 'Why it matters.', 'Shown in \\[evidence f1\\].',
    'Authorship: Pi suggestion accepted by the researcher.', 'Authorship: suggestion from Codex, accepted by the researcher.',
    'Stage: proposed experiment plan; no observations recorded.', 'Stage: user-recorded observation, not independently verified.', 'Interpretation: Promising',
    'Food security → motivates → Yield \\*falls\\* \\<b\\>', 'f1 → shows → Sparse data',
    'Challenges — your assessment', 'Evidence note ID: f1.', 'Proposed by Claude Code; kept by the researcher.', 'Small sample.',
    'Source status: current. Your PDF highlight', 'Library paper ID: p1. Evidence version: v1.', '> Yield fell by 12%.', '> Second line.',
    'Paper: Maize under stress (2024). A. Author', 'Section: Method. Excerpt 2.', 'DOI: 10.1/x', 'Original source: <https://example.org/a%20b>', 'Excerpt recorded: 2026-01-02',
    'Recorded PDF page: 7. Document fingerprint: abc. Check that the reader opens the same PDF version.',
    'Source status: outdated. Saved AI insight (secondary evidence)', 'Insight saved: 2026-01-03 · pi-model',
    'Sub-question: In maize?', 'No evidence captured yet. This is a coverage gap in this investigation, not proof of a gap in the literature.',
    'Selected library paper. Library paper ID: p9.', 'Probably \\[evidence f1\\].', 'Replicate.',
  ]) assert.ok(out.includes(fact), 'missing: ' + fact);
  // f1 informs both the challenge and the claim: full provenance once, then a pointer.
  assert.equal(out.split('Evidence note ID: f1.').length - 1, 1);
  assert.equal(out.split('See evidence note f1 above.').length - 1, 1);
  assert.equal(out.split('Evidence note ID: f2.').length - 1, 1);
});

test('an empty canvas map exports its gaps, not empty headings', () => {
  const out = investigationMarkdown(map());
  assert.match(out, /## Introduction\n\nNo motivation yet\. Say why this work matters\.\n/);
  assert.match(out, /## Related work\n\nNo saved passages or papers yet\./);
  assert.match(out, /### Working answer\n\nNot written yet\.\n\n### Next steps\n\nNot written yet\.\n/);
  assert.doesNotMatch(out, /## Not in the storyline|## Explicit relationships/);
});
