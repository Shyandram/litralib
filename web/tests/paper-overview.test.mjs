import test from 'node:test';
import assert from 'node:assert/strict';
import { overviewLead, overviewSections, overviewText } from '../public/paper-overview.js';

const summary = { tldr: '  One-step   diffusion. ', problem: ['Slow sampling.'], method: ['Start from the photo.', ' ', 'Denoise once.'], results: [], limitations: 'Needs a teacher.', keywords: ['diffusion'] };

test('overview sections follow the question order and drop empty fields', () => {
  const sections = overviewSections(summary);
  assert.deepEqual(sections.map((section) => section.field), ['problem', 'method', 'limitations']);
  assert.deepEqual(sections[1].paragraphs, ['Start from the photo.', 'Denoise once.']);
  assert.equal(sections[0].heading, 'What problem does it address?');
  assert.deepEqual(overviewSections({}), []);
  assert.equal(overviewLead(summary), 'One-step diffusion.');
});

test('the copied overview is plain text with headings and bullets', () => {
  assert.equal(overviewText('OSEDiff', summary), 'OSEDiff\n\nOne-step diffusion.\n\nWhat problem does it address?\n- Slow sampling.\n\nHow does it work?\n- Start from the photo.\n- Denoise once.\n\nWhere does it break?\n- Needs a teacher.');
});
