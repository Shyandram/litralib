// Examples contain reasoning only; evidence must be captured from a real library source.
export const researchExamples = [
  { id: 'compare', title: 'Compare two explanations', description: 'Explore urban cooling with two explanations and a check to distinguish them.',
    question: 'Example: Why do trees cool some streets more than others?',
    nodes: [
      ['question', 'Why do trees cool some streets more than others?', 'Example question. Add library papers, then use Find evidence to keep passages with their sources.'],
      ['claim', 'Could shade explain the difference?', 'Illustrative hypothesis, not an established finding. Look for measurements that separate shade from evaporation.'],
      ['claim', 'Could water availability explain the difference?', 'Illustrative alternative. Keep evidence that supports or challenges this explanation.'],
      ['answer', 'Working answer: evidence still needed', 'Compare sources before drawing a conclusion. Cite kept passages and state what remains uncertain.'],
      ['next', 'Compare shaded sites under wet and dry conditions', 'Example next check. Define what would distinguish the explanations. This is not a completed experiment.'],
    ], edges: [[0,1,'possible explanation'],[0,2,'alternative explanation'],[1,3,'evaluate against evidence'],[2,3,'evaluate against evidence'],[3,4,'check next']] },
  { id: 'experiment', title: 'Plan a research test', description: 'Move from an observation to a question, a planned experiment and a working answer.',
    question: 'Example: Does retrieval help when relevant documents are missing?',
    nodes: [
      ['statement', 'Example observation: an answer changes with the retrieved documents', 'A fictional observation for learning the workflow. Replace it with your own recorded result and conditions.'],
      ['question', 'Does retrieval help when relevant documents are missing?', 'Find original evaluations and counterexamples. Keep passages from your library as evidence.'],
      ['experiment', 'Compare answers with and without the relevant document', 'Planned example only. Hold the questions and model fixed; define answer correctness and record errors.'],
      ['answer', 'Working answer: the test has not been run', 'Summarize only what the evidence supports. Separate a proposed experiment from observed results.'],
    ], edges: [[0,1,'raises'],[1,2,'tested by'],[2,3,'would inform']] },
];

export function exampleResearchDraft(id, uuid = () => crypto.randomUUID()) {
  const example = researchExamples.find(item => item.id === id);
  if (!example) throw new Error('Choose an available research example.');
  const nodes = example.nodes.map(([type, label, details], index) => ({
    id: uuid(), type, label, details, interpretation: '', origin: 'user',
    ...(type === 'experiment' ? { experimentStatus: 'planned' } : {}),
    position: { x: (index % 3) * 310, y: Math.floor(index / 3) * 210 },
  }));
  return { question: example.question, paperIds: [], subquestions: [], findings: [], answer: '', nextSteps: '',
    canvas: { version: 1, includeLegacy: false, nodes,
      edges: example.edges.map(([source, target, relation]) => ({ id: uuid(), source: nodes[source].id, target: nodes[target].id, relation })) },
  };
}
