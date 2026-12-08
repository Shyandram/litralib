// A map made before the research canvas existed: its Markdown export must never change.
export const legacy = {
  question: 'Does *drought* reduce yield?',
  subquestions: [{ id: 'sq1', text: 'In maize?' }, { id: 'sq2', text: 'In wheat?' }],
  paperIds: ['p1'],
  findings: [
    { id: 'f1', subquestionId: 'sq1', position: 'challenges', note: 'Small sample.', proposedBy: 'Claude Code', evidence: { paperId: 'p1', field: 'method', index: 1, kind: 'highlight', quote: 'Yield fell by 12%.\nSecond line.', version: 'v1', state: 'current',
      source: { title: 'Maize under stress', authors: 'A. Author', year: '2024', doi: '10.1/x', url: 'https://example.org/a b', createdAt: '2026-01-02', model: '', page: 7, documentFingerprint: 'abc' } } },
    { id: 'f2', subquestionId: '', position: 'supports', note: '', evidence: { paperId: 'p1', field: 'abstract', index: 0, kind: 'insight', quote: 'A summary.', version: 'v2', state: 'outdated', source: { title: 'Maize under stress', authors: 'A. Author', year: '2024', doi: '', url: '', createdAt: '2026-01-03', model: 'pi-model' } } },
  ],
  answer: 'Probably [evidence f1].',
  nextSteps: '',
};
// Captured from the export as it was before storyline order (commit df62b380).
export const legacyMarkdown = "# Does \\*drought\\* reduce yield?\n\nPrivate research investigation. Stances and conclusions are the researcher's assessments, not automatically verified claims.\n\n## Overall question\n\n### Supports — your assessment\n\nEvidence note ID: f2.\n\nSource status: outdated. Saved AI insight (secondary evidence); verify against the original paper.\n\nLibrary paper ID: p1. Evidence version: v2.\n\n> A summary.\n\nPaper: Maize under stress (2024). A. Author\nSection: Abstract. Excerpt 1.\nInsight saved: 2026-01-03 · pi-model\n\n## In maize?\n\n### Challenges — your assessment\n\nEvidence note ID: f1.\n\nProposed by Claude Code; kept by the researcher.\n\nSmall sample.\n\nSource status: current. Your PDF highlight (recorded document version); verify against the original paper.\n\nLibrary paper ID: p1. Evidence version: v1.\n\n> Yield fell by 12%.\n> Second line.\n\nPaper: Maize under stress (2024). A. Author\nSection: Method. Excerpt 2.\nDOI: 10.1/x\nOriginal source: <https://example.org/a%20b>\nExcerpt recorded: 2026-01-02\nRecorded PDF page: 7. Document fingerprint: abc. Check that the reader opens the same PDF version.\n\n## In wheat?\n\nNo evidence captured yet. This is a coverage gap in this investigation, not proof of a gap in the literature.\n\n## Working answer\n\nProbably \\[evidence f1\\].\n\n## Next steps\n\nNot written yet.\n";
