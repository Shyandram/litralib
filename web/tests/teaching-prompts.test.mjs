import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paperInsightsPrompt, INSIGHTS_SCHEMA } from '../src/pi-prompts.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { parsePiSummary, PiPaperService } from '../src/pi-paper.mjs';
import { parseSlidesPlan } from '../src/generated-slides-state.mjs';
import { teachingPromptCases } from './fixtures/teaching-prompt-cases.mjs';
import { readerSlidesPlan } from './fixtures/reader-pdf.mjs';

for (const sample of teachingPromptCases) test(`Teaching contract: ${sample.name}`, () => {
  const summary = { ...INSIGHTS_SCHEMA, tldr: sample.task, problem: [sample.task], method: [sample.mechanism], results: [sample.result], limitations: ['Other claims are not established by the supplied source.'] };
  const saved = parsePiSummary(JSON.stringify(summary));
  const source = { metadata: { title: sample.name }, text: `${sample.task} ${sample.mechanism} ${sample.result}`, source: { kind: 'pdf' } };
  const insightPrompt = paperInsightsPrompt(source);
  const deckPrompt = slidesPrompt({ savedInsights: saved, originalPaperText: source.text, figures: [{ index: 0, page: 1 }, { index: 1, page: 2 }] }, 2);
  assert.ok(insightPrompt.includes(sample.mechanism)); assert.ok(deckPrompt.includes(sample.mechanism));
  assert.ok(deckPrompt.includes(sample.result));
  assert.match(insightPrompt, /self-contained English explanation/);
  assert.match(insightPrompt, /define essential terms\/acronyms/);
  assert.match(insightPrompt, /what changes and why/);
  assert.match(insightPrompt, /metric direction, baseline/);
  assert.match(insightPrompt, /never invent/);
  assert.match(deckPrompt, /savedInsights.*foundation/);
  assert.match(deckPrompt, /without the paper or presenter/);
  assert.match(deckPrompt, /what the reader can explain/);
  assert.match(deckPrompt, /not a measured percentage/);
  assert.match(deckPrompt, /never silently repeats a contradicted claim/);
  const plan = parseSlidesPlan(readerSlidesPlan(), { title: sample.name }, [{ page: 1 }, { page: 2 }]);
  assert.ok(plan.length <= 16);
});

test('The live insight service uses the teaching prompt without changing quota or sending private paper fields', async () => {
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const identity = { accountId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', role: 'editor-pro' };
  const summary = { ...INSIGHTS_SCHEMA, tldr: 'A source-grounded explanation.', method: ['Input features are transformed to outputs.'], limitations: ['Generalization is not established.'] };
  let prompt = '';
  const service = new PiPaperService({}, assistant, { sourceReader: async () => ({ text: 'PUBLIC PAPER EVIDENCE', source: { kind: 'pdf' } }), runner: async input => { prompt = input.prompt; return { answer: JSON.stringify(summary), model: 'test' }; } });
  const paper = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'Test paper', arxiv: '1706.03762', note: 'PRIVATE NOTE' };
  const job = await service.start(paper, identity, { action: 'summarize' }); await service.queue;
  assert.equal(service.get(job.id, identity).status, 'completed');
  assert.match(prompt, /self-contained English explanation/);
  assert.match(prompt, /PUBLIC PAPER EVIDENCE/); assert.doesNotMatch(prompt, /PRIVATE NOTE/);
  assert.equal(service.usage.overview(identity.accountId, identity.role).used, 1);
  assert.equal(service.history(paper, identity.accountId).summary.tldr, summary.tldr);
});
