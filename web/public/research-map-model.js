export function researchMapModel(
  draft,
  { papers = [], expanded = new Set() } = {},
) {
  const nodes = [],
    edges = [];
  const add = (id, type, label, parent, extra = {}) => {
    nodes.push({ id, type, label, ...extra });
    if (parent) edges.push({ id: 'edge:' + id, source: parent, target: id });
  };
  const free = draft.canvas && !draft.canvas.includeLegacy;
  if (!free)
    add(
      'question',
      'question',
      draft.question || 'What do you want to understand?',
    );
  for (const question of draft.subquestions)
    add(question.id, 'subquestion', question.text, free ? null : 'question');
  const groups = new Map();
  for (const finding of draft.findings) {
    const parent = draft.subquestions.some(
      (q) => q.id === finding.subquestionId,
    )
      ? finding.subquestionId
      : 'question';
    const list = groups.get(parent) || [];
    list.push(finding);
    groups.set(parent, list);
  }
  for (const [parent, findings] of groups) {
    const shown =
      free || expanded.has(parent) ? findings : findings.slice(0, 3);
    for (const finding of shown) {
      const e = finding.evidence;
      add(
        finding.id,
        'evidence',
        e.quote?.trim() || 'Source excerpt unavailable',
        free && parent === 'question' ? null : parent,
        { position: finding.position, state: e.state },
      );
      add(
        'source:' + finding.id,
        'source',
        `${e.source?.title || 'Source paper'}${
          e.source?.page ? ' · p. ' + e.source.page : ''
        }\n${
          e.kind === 'insight'
            ? 'Saved AI insight'
            : e.kind === 'highlight'
            ? 'Original PDF highlight'
            : 'Library abstract'
        }`,
        finding.id,
        { state: e.state },
      );
    }
    if (shown.length < findings.length)
      add(
        'more:' + parent,
        'more',
        `Show ${findings.length - shown.length} more saved passages`,
        parent,
        { parent },
      );
  }
  if (papers.length) {
    add(
      'papers',
      'collection',
      `${papers.length} selected library papers`,
      free ? null : 'question',
    );
    for (const paper of papers)
      add('paper:' + paper.id, 'paper', paper.title, 'papers', {
        paperId: paper.id,
      });
  }
  if (!free || draft.answer)
    add(
      'answer',
      'answer',
      `Working answer\n${
        draft.answer.replace(/\[evidence [a-f0-9-]+\]/gi, '[source]') ||
        'Bring the evidence together'
      }`,
      free ? null : 'question',
    );
  if (!free || draft.nextSteps)
    add(
      'next',
      'next',
      `Next check\n${draft.nextSteps || 'What could change your answer?'}`,
      nodes.some((n) => n.id === 'answer') ? 'answer' : null,
    );
  for (const custom of draft.canvas?.nodes || [])
    add(custom.id, custom.type, custom.label, null, {
      custom: true,
      experimentStatus: custom.experimentStatus,
      canvasPosition: custom.position,
    });
  const visible = new Set(nodes.map((n) => n.id));
  for (const edge of draft.canvas?.edges || [])
    if (visible.has(edge.source) && visible.has(edge.target))
      edges.push({ ...edge, kind: 'relation' });
  for (const custom of draft.canvas?.nodes || [])
    for (const note of draft.findings)
      if (
        custom.details.includes(`[evidence ${note.id}]`) &&
        visible.has(note.id)
      )
        edges.push({
          id: 'citation:' + custom.id + ':' + note.id,
          source: note.id,
          target: custom.id,
          kind: 'citation',
        });
  if (!nodes.length)
    add(
      'empty',
      'empty',
      'Start with a question, observation or idea · use Add to map',
      null,
    );
  for (const note of draft.findings)
    if (
      nodes.some((item) => item.id === note.id) &&
      draft.answer.includes(`[evidence ${note.id}]`)
    )
      edges.push({
        id: 'citation:' + note.id,
        source: note.id,
        target: 'answer',
        kind: 'citation',
      });
  for (const n of nodes)
    if (draft.canvas?.layout?.[n.id])
      n.canvasPosition = draft.canvas.layout[n.id];
  return { nodes, edges };
}
