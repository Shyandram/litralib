import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { parseSlidesPlan } from '../src/generated-slides-state.mjs';

// No SOURCE text: every match below comes from the instructions or the schema, not the paper.
test('prompt asks for the three front slides', () => {
  const prompt = slidesPrompt({}, 3);
  for (const pattern of [/contributions/, /novelty/, /self:true/, /Steps/, /higher better/, /figureNote/, /role.{0,4}ablation/]) assert.match(prompt, pattern);
});

// The validator blanks an overlong name and shortens an overlong role/does/gap/thisPaper at a word boundary.
test('prompt states every front-slide limit the validator enforces', () => {
  const prompt = slidesPrompt({}, 3);
  for (const pattern of [/name: under 80 characters, exactly as printed/, /role: one line, under 90 characters/, /does: [^.]*under 100 characters/, /gap: [^.]*under 100 characters/, /thisPaper.{0,20}required.{0,40}under 150 characters/i, /figureNote: [^.]*under 200 characters/, /cells \(<=65 characters\)/, /2-6 columns and 2-5 rows/]) assert.match(prompt, pattern);
  assert.equal(prompt.match(/name: under 80 characters/g).length, 2, 'both contribution and prior names state the cap');
  assert.match(prompt, /comparison figure[^.]*counts toward/i);
});

// Weaker models misread a table that the PDF text lists one column at a time.
test('prompt explains tables that reach the model one column at a time', () => {
  const prompt = slidesPrompt({}, 3);
  assert.match(prompt, /one column at a time/i);
  assert.match(prompt, /method names[^.]*in order[^.]*each column's values[^.]*same order/i);
  assert.match(prompt, /Nth value[^.]*Nth method/);
  assert.match(prompt, /check[^.]*sentences that quote numbers/i);
  assert.match(prompt, /can't be paired with certainty, leave that row out/i);
  assert.match(prompt, /sourceQuote may be the table caption/i);
  assert.match(prompt, /^Tables in originalPaperText may appear one column at a time/m);
  // The general row-quote rule carries the same caption exception, so the prompt does not contradict itself.
  assert.match(prompt, /sourceQuote containing its cells; when the table is listed one column at a time, the table caption is accepted and the cells are checked against the table text instead\./);
  for (const [sentence] of prompt.matchAll(/[^.\n]*exact originalPaperText sourceQuote containing its cells[^\n]*/g)) assert.match(sentence, /caption is accepted/);
  // Guidance sits in the headline-table rule, ahead of the schema, and stays short.
  assert.ok(prompt.indexOf('one column at a time') < prompt.indexOf('SCHEMA JSON:'));
  const rule = /Tables in originalPaperText[^\n]*/.exec(prompt)?.[0] || '';
  assert.ok(rule && rule.length < 700, `rule is ${rule.length} characters`);
});

const quotes = value => Array.isArray(value) ? value.flatMap(quotes) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => key === 'sourceQuote' ? [item] : quotes(item)) : [];

test('schema examples pass the validator', () => {
  const prompt = slidesPrompt({ savedInsights: { equations: [{ latex: 'x' }] } }, 3);
  const schema = JSON.parse(prompt.split('SCHEMA JSON:\n')[1].split('\nSOURCE JSON:')[0]);
  assert.deepEqual(schema.slides.slice(0, 3).map(slide => slide.kind), ['contributions', 'novelty', 'results']);
  const sourceText = quotes(schema).join('\n');
  const figures = [{ page: 2, label: 'Figure 1', caption: 'Overview of the method.' }, { page: 5, label: 'Figure 2', caption: 'Pipeline details.' }, { page: 7, label: 'Figure 3', caption: 'Qualitative comparison with state-of-the-art methods.', role: 'comparison' }];
  const plan = parseSlidesPlan(JSON.stringify(schema), { title: 'Example' }, figures, { sourceText, equations: [{ latex: 'x' }] });
  assert.deepEqual(plan.slice(0, 4).map(slide => slide.kind), ['cover', 'contributions', 'novelty', 'results']);
  // Nothing in the example is dropped: every shape the prompt shows is one the validator keeps.
  assert.equal(plan.length, schema.slides.length + 1);
  assert.ok(plan[1].items.every(item => item.name), 'every example contribution name is grounded');
  assert.ok(plan[2].prior.every(item => item.name !== 'Usual approach'), 'every example prior name is grounded');
  assert.equal(plan[3].role, 'headline'); assert.equal(plan[3].figureIndex, 2); assert.ok(plan[3].figureNote);
  assert.ok(plan.some(slide => slide.role === 'ablation' && slide.table));
});

// Final fix F1/F7: the comparison-free shape the prompt describes is one the validator keeps, figure attached.
test('the prompt\'s text headline for a paper without comparisons passes the validator', () => {
  const prompt = slidesPrompt({ savedInsights: { equations: [{ latex: 'x' }] } }, 3);
  assert.match(prompt, /slide 3 is a kind=text slide with role=headline/);
  assert.match(prompt, /attaches the comparison figure to it too/);
  assert.match(prompt, /headline and ablation tables mark exactly one row self:true[^.]*; any other results table needs at least two rows/i);
  const schema = JSON.parse(prompt.split('SCHEMA JSON:\n')[1].split('\nSOURCE JSON:')[0]);
  schema.slides[2] = { kind: 'text', role: 'headline', section: 'Evidence', title: 'There is no comparison with earlier methods', bullets: ['The paper compares against no earlier method.'], speakerNotes: 'Say what the evidence is instead.' };
  const sourceText = quotes(schema).join('\n');
  const figures = [{ page: 2, label: 'Figure 1', caption: 'Overview of the method.' }, { page: 5, label: 'Figure 2', caption: 'Pipeline details.' }, { page: 7, label: 'Figure 3', caption: 'Visual comparison of our variants.', role: 'comparison' }];
  const plan = parseSlidesPlan(JSON.stringify(schema), { title: 'Example' }, figures, { sourceText, equations: [{ latex: 'x' }] });
  assert.deepEqual(plan.slice(0, 4).map(slide => slide.kind), ['cover', 'contributions', 'novelty', 'figure']);
  assert.equal(plan[3].role, 'headline'); assert.equal(plan[3].figureIndex, 2);
  assert.ok(plan.some(slide => slide.role === 'ablation' && slide.table));
});
