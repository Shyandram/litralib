export const analysisNodeTypes = [
  'motivation',
  'challenge',
  'question',
  'claim',
  'statement',
  'experiment',
  'idea',
  'note',
  'answer',
  'next',
];
// Who wrote accepted content: one of the person's own AI tools (named), or Pi.
const author = (item) => (item.agentName ? { origin: 'agent', agentName: item.agentName } : { origin: 'pi' });
export function analysisFingerprint(draft) {
  return JSON.stringify({
    id: draft.id,
    question: draft.question,
    subquestions: draft.subquestions,
    paperIds: draft.paperIds,
    findings: draft.findings,
    answer: draft.answer,
    nextSteps: draft.nextSteps,
    canvas: draft.canvas && {
      includeLegacy: draft.canvas.includeLegacy,
      nodes: draft.canvas.nodes.map(({ position, ...node }) => node),
      edges: draft.canvas.edges,
    },
  });
}
// Design steps may name an earlier proposed node as `new:<key>`; that step must be accepted first.
export function analysisPrerequisites(item) {
  const p = item.proposal || {};
  return [p.connectTo, p.source, p.target]
    .filter((id) => typeof id === 'string' && id.startsWith('new:'))
    .map((id) => id.slice(4));
}
export function applyAnalysisRecommendation(
  draft,
  item,
  makeId = () => crypto.randomUUID(),
  created = new Map(),
) {
  const next = structuredClone(draft),
    p = item.proposal;
  next.canvas ||= {
    version: 1,
    includeLegacy: true,
    nodes: [],
    edges: [],
    layout: {},
  };
  const canvas = next.canvas;
  const custom = (id) => {
    const n = canvas.nodes.find((n) => n.id === id);
    if (!n)
      throw new Error(
        'This recommendation refers to a node that changed. Analyze the map again.',
      );
    return n;
  };
  const endpoints = new Set([
    ...canvas.nodes.map((n) => n.id),
    ...next.findings.flatMap((f) => [f.id, 'source:' + f.id]),
    ...next.paperIds.map((id) => 'paper:' + id),
    ...next.subquestions.map((q) => q.id),
    ...(!canvas.includeLegacy ? [] : ['question', 'answer', 'next']),
    ...(next.answer ? ['answer'] : []),
    ...(next.nextSteps ? ['next'] : []),
  ]);
  const resolve = (id) => {
    if (typeof id !== 'string' || !id.startsWith('new:')) return id;
    const actual = created.get(id.slice(4));
    if (!actual)
      throw new Error('Accept the design step this one builds on first.');
    return actual;
  };
  const connect = (from, to, relation) => {
    const source = resolve(from),
      target = resolve(to);
    if (
      !endpoints.has(source) ||
      !endpoints.has(target) ||
      source === target ||
      !relation?.trim()
    )
      throw new Error('The proposed connection is no longer valid.');
    if (
      !canvas.edges.some(
        (e) =>
          e.source === source && e.target === target && e.relation === relation,
      )
    )
      canvas.edges.push({ id: makeId(), source, target, relation });
  };
  let selected;
  if (item.type === 'add_node') {
    if (!analysisNodeTypes.includes(p.type) || !p.label?.trim())
      throw new Error('The proposed node is invalid.');
    const n = {
      id: makeId(),
      type: p.type,
      label: p.label,
      details: p.details || '',
      interpretation: '',
      ...author(item),
      ...(p.type === 'experiment' ? { experimentStatus: 'planned' } : {}),
    };
    canvas.nodes.push(n);
    endpoints.add(n.id);
    selected = n.id;
    if (p.connectTo)
      connect(
        p.direction === 'to' ? n.id : p.connectTo,
        p.direction === 'to' ? p.connectTo : n.id,
        p.relation,
      );
  } else if (item.type === 'add_evidence') {
    // Mirrors keeping a candidate passage: one finding per passage per map, within the 12-paper and 80-passage limits.
    if (next.findings.some((f) => f.evidence.paperId === p.paperId && f.evidence.field === p.field && f.evidence.index === p.index))
      throw new Error('This passage is already saved on this map.');
    if (next.findings.length >= 80 || (!next.paperIds.includes(p.paperId) && next.paperIds.length >= 12))
      throw new Error('A map can hold 80 passages from 12 papers.');
    if (!next.paperIds.includes(p.paperId)) next.paperIds.push(p.paperId);
    const finding = {
      id: makeId(),
      subquestionId: '',
      position: p.position,
      // The proposer's note is labelled so it never reads as the researcher's own interpretation.
      note: p.note ? (item.agentName ? `Agent note (${item.agentName}): ${p.note}` : `Pi note: ${p.note}`) : '',
      proposedBy: item.agentName || 'Pi',
      evidence: { paperId: p.paperId, field: p.field, index: p.index, version: p.version, kind: p.kind, quote: p.quote, state: 'current' },
    };
    next.findings.push(finding);
    endpoints.add(finding.id);
    selected = finding.id;
    if (p.connectTo) connect(p.connectTo, finding.id, p.relation || 'informed by');
  } else if (item.type === 'remove_node') {
    custom(p.nodeId);
    canvas.nodes = canvas.nodes.filter((n) => n.id !== p.nodeId);
    canvas.edges = canvas.edges.filter(
      (e) => e.source !== p.nodeId && e.target !== p.nodeId,
    );
    delete canvas.layout?.[p.nodeId];
  } else if (item.type === 'revise_node') {
    const n = custom(p.nodeId);
    if (n.type === 'experiment')
      throw new Error('Pi cannot rewrite recorded observations.');
    if (p.label !== undefined) n.label = p.label;
    if (p.details !== undefined) n.details = p.details;
    Object.assign(n, author(item));
    selected = n.id;
  } else if (item.type === 'merge_nodes') {
    const originals = p.nodeIds.map(custom),
      first = originals[0];
    if (
      originals.length < 2 ||
      originals.some((n) => n.type !== first.type || n.type === 'experiment')
    )
      throw new Error('Merge only compatible reasoning nodes.');
    const preserved = originals
      .map(
        (n) =>
          `Original ${n.type}: ${n.label}\n${n.details}${
            n.interpretation ? '\nInterpretation: ' + n.interpretation : ''
          }`,
      )
      .join('\n\n');
    const details = [p.details, 'Original records retained:\n' + preserved]
      .filter(Boolean)
      .join('\n\n');
    if (details.length > 8000)
      throw new Error(
        'The original notes are too long to merge safely. Keep the nodes separate.',
      );
    first.label = p.label;
    first.details = details;
    Object.assign(first, author(item));
    const removed = new Set(p.nodeIds.slice(1));
    canvas.nodes = canvas.nodes.filter((n) => !removed.has(n.id));
    for (const id of removed) delete canvas.layout?.[id];
    for (const e of canvas.edges) {
      if (removed.has(e.source)) e.source = first.id;
      if (removed.has(e.target)) e.target = first.id;
    }
    canvas.edges = canvas.edges.filter(
      (e, i, all) =>
        e.source !== e.target &&
        all.findIndex(
          (other) =>
            other.source === e.source &&
            other.target === e.target &&
            other.relation === e.relation,
        ) === i,
    );
    selected = first.id;
  } else if (item.type === 'add_edge') connect(p.source, p.target, p.relation);
  else if (item.type === 'remove_edge') {
    if (!canvas.edges.some((e) => e.id === p.edgeId))
      throw new Error('This connection already changed.');
    canvas.edges = canvas.edges.filter((e) => e.id !== p.edgeId);
  } else throw new Error('Unsupported recommendation.');
  if (canvas.nodes.length > 60 || canvas.edges.length > 180)
    throw new Error(
      'This edit exceeds the map limit. Remove an unused node or connection first.',
    );
  return {
    draft: next,
    selected,
    ...(['add_node', 'add_evidence'].includes(item.type) && p.key ? { createdKey: p.key } : {}),
  };
}
