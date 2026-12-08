// A research map read as a paper: Introduction (motivation, challenges, question, claims), Related work (saved passages
// and papers under the Challenge or Claim they inform), Approach, Experiments, Conclusion. Nothing is stored: this is
// worked out from node types, connections and positions each time, for the Storyline view and the Markdown export.
const item = (id, type, label, extra = {}) => ({ id, type, label: label || '', text: '', interpretation: '', experimentStatus: '', origin: 'user', agentName: '', position: '', paperId: '', state: '', ...extra });
const nodeItem = (n) => item(n.id, n.type, n.label, { text: n.details || '', interpretation: n.interpretation || '', experimentStatus: n.type === 'experiment' ? n.experimentStatus || 'recorded' : '', origin: n.origin || 'user', agentName: n.agentName || '' });
const ROW = 40; // nodes within one row height read left to right

export function researchStoryline(workspace, papers = []) {
  const canvas = workspace.canvas || { nodes: [], edges: [], layout: {} };
  const nodes = canvas.nodes || [], edges = canvas.edges || [], layout = canvas.layout || {}, findings = workspace.findings || [];
  const place = new Map(nodes.map((n, index) => {
    const at = layout[n.id] || n.position;
    return [n.id, at ? [0, Math.round(at.y / ROW), at.x, index] : [1, 0, 0, index]];
  }));
  const before = (a, b) => { const x = place.get(a), y = place.get(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]; };
  // A node waits for the nodes of its own group that connect to it; a cycle is broken at its first node by position.
  const ordered = (type) => {
    const left = nodes.filter((n) => n.type === type).map((n) => n.id).sort(before), inGroup = new Set(left), out = [];
    const waits = new Map(left.map((id) => [id, new Set()]));
    for (const e of edges) if (inGroup.has(e.source) && inGroup.has(e.target) && e.source !== e.target) waits.get(e.target).add(e.source);
    while (left.length) {
      const at = Math.max(0, left.findIndex((id) => !waits.get(id).size)), [id] = left.splice(at, 1);
      out.push(id);
      for (const set of waits.values()) set.delete(id);
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return out.map((id) => nodeItem(byId.get(id)));
  };
  const group = (id, title, items, missing = '', addType = '') => ({ id, title, pointType: '', missing: items.length ? '' : missing, addType: items.length ? '' : addType, items });

  const motivations = ordered('motivation'), challenges = ordered('challenge'), claims = ordered('claim'), ideas = ordered('idea'), statements = ordered('statement');
  const question = [
    // On a free canvas the map's name is only its title; the classic layout shows it as the question.
    ...(workspace.question && !(workspace.canvas && !workspace.canvas.includeLegacy) ? [item('question', 'question', workspace.question)] : []),
    ...(workspace.subquestions || []).map((q) => item(q.id, 'subquestion', q.text)),
    ...ordered('question'),
  ];

  // Related work: a passage belongs to a point when the two are connected (the passage, its source or its paper, in
  // either direction) or the point's text cites it.
  const linked = new Map();
  for (const e of edges) for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) (linked.get(a) || linked.set(a, new Set()).get(a)).add(b);
  const titles = new Map(papers.map((p) => [p.id, p.title]));
  const passage = (f) => item(f.id, 'evidence', f.evidence?.source?.title || titles.get(f.evidence?.paperId) || 'Source paper', { text: f.evidence?.quote || '', interpretation: f.note || '', position: f.position || '', paperId: f.evidence?.paperId || '', state: f.evidence?.state || '' });
  const withPassages = new Set(findings.map((f) => f.evidence?.paperId));
  const loosePapers = (workspace.paperIds || []).filter((id) => !withPassages.has(id));
  const paper = (id) => item('paper:' + id, 'paper', titles.get(id) || 'Library paper', { paperId: id });
  const placed = new Set(), related = [];
  for (const point of [...challenges, ...claims]) {
    const near = linked.get(point.id) || new Set();
    const mine = findings.filter((f) => near.has(f.id) || near.has('source:' + f.id) || near.has('paper:' + f.evidence?.paperId) || point.text.includes(`[evidence ${f.id}]`));
    const minePapers = loosePapers.filter((id) => near.has('paper:' + id));
    for (const f of mine) placed.add(f.id);
    for (const id of minePapers) placed.add('paper:' + id);
    if (mine.length || minePapers.length) related.push({ ...group(point.id, point.label, [...mine.map(passage), ...minePapers.map(paper)]), pointType: point.type });
  }
  const background = [...findings.filter((f) => !placed.has(f.id)).map(passage), ...loosePapers.filter((id) => !placed.has('paper:' + id)).map(paper)];
  if (background.length) related.push(group('background', 'Background', background));

  return {
    sections: [
      { id: 'introduction', title: 'Introduction', missing: '', groups: [
        group('motivations', 'Motivation', motivations, 'No motivation yet. Say why this work matters.', 'motivation'),
        group('challenges', 'Challenges', challenges, 'No challenge yet. Say what is hard or missing.', 'challenge'),
        group('question', 'Question', question, 'No question yet. Say what you want to find out.', 'question'),
        group('claims', 'Claims', claims, 'No claim yet. Say what this work shows.', 'claim'),
      ] },
      { id: 'related', title: 'Related work', missing: related.length ? '' : 'No saved passages or papers yet. Keep evidence from your library to fill this section.', groups: related },
      { id: 'approach', title: 'Approach', missing: '', groups: [
        group('ideas', 'Ideas', ideas, statements.length ? '' : 'No approach yet. Add an idea or a statement.', statements.length ? '' : 'idea'),
        group('statements', 'Statements', statements),
      ] },
      { id: 'experiments', title: 'Experiments', missing: '', groups: [group('experiments', 'Experiments', ordered('experiment'), 'No experiment yet. Plan one or record what you observed.', 'experiment')] },
      { id: 'conclusion', title: 'Conclusion', missing: '', groups: [
        group('answer', 'Answer', [...(workspace.answer ? [item('answer', 'answer', 'Working answer', { text: workspace.answer })] : []), ...ordered('answer')], 'No answer yet. Bring the evidence together.', 'answer'),
        group('next', 'Next checks', [...(workspace.nextSteps ? [item('next', 'next', 'Next check', { text: workspace.nextSteps })] : []), ...ordered('next')]),
      ] },
    ],
    notes: ordered('note'),
  };
}
