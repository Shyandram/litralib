export function reviewFixture(snapshot) {
  const custom = snapshot.nodes.filter((n) => n.editable),
    claim = custom.find((n) => n.type === 'claim'),
    note = custom.find((n) => n.type === 'note');
  return {
    summary:
      'The map has a plausible question but its causal argument remains conditional.',
    strengths: [
      {
        text: 'The pilot is separated from interpretation.',
        nodeIds: [claim.id],
        evidenceIds: [],
      },
    ],
    concerns: [
      {
        text: 'A replication or counterexample is needed.',
        nodeIds: [claim.id],
        evidenceIds: snapshot.evidence.slice(0, 1).map((e) => e.id),
      },
    ],
    recommendations: [
      {
        type: 'add_node',
        reason: 'Check whether the claim transfers to a different setting.',
        caveat: 'A proposed question, not an observed result.',
        nodeIds: [claim.id],
        evidenceIds: [],
        proposal: {
          type: 'question',
          label: 'Does cooling change at other dry sites?',
          details: 'Plan a replication before generalizing.',
          connectTo: claim.id,
          direction: 'from',
          relation: 'tested by',
        },
      },
      ...(note
        ? [
            {
              type: 'remove_node',
              reason: 'This planning note duplicates work outside this map.',
              caveat: 'Keep it if it records a distinct uncertainty.',
              nodeIds: [note.id],
              evidenceIds: [],
              proposal: { nodeId: note.id },
            },
          ]
        : []),
    ],
    limitations: [
      'Only this saved map and bounded source excerpts were reviewed; empirical truth was not established.',
    ],
  };
}

// Design guidance: a claim, a planned experiment that tests it (linked by key) and an evidence-need question.
export function designFixture(snapshot, anchorId) {
  const anchor = anchorId || snapshot.nodes.find((n) => n.editable).id;
  return {
    summary: 'Turn the pilot into a comparison of wet and dry sites.',
    strengths: [{ text: 'The question names a setting.', nodeIds: [anchor], evidenceIds: [] }],
    concerns: [{ text: 'Shade could explain the cooling difference.', nodeIds: [anchor], evidenceIds: [] }],
    recommendations: [
      {
        type: 'add_node',
        reason: 'State a claim the study can challenge.',
        caveat: 'A hypothesis, not a finding.',
        nodeIds: [anchor],
        evidenceIds: [],
        proposal: { type: 'claim', key: 'water-claim', label: 'Water availability limits tree cooling', details: 'Challenged if dry sites cool as much as wet sites.', connectTo: anchor, direction: 'from', relation: 'hypothesis' },
      },
      {
        type: 'add_node',
        reason: 'Compare sites that differ mainly in water.',
        caveat: 'Planned only.',
        nodeIds: [],
        evidenceIds: [],
        proposal: { type: 'experiment', key: 'site-comparison', label: 'Compare matched wet and dry sites', details: 'Vary irrigation, hold species and canopy constant, measure surface temperature.', connectTo: 'new:water-claim', direction: 'from', relation: 'tested by' },
      },
      {
        type: 'add_node',
        reason: 'Check what the library already says.',
        caveat: '',
        nodeIds: [],
        evidenceIds: [],
        proposal: { type: 'question', label: 'Does shade explain cooling differences?', details: '', connectTo: 'new:water-claim', direction: 'to', relation: 'challenges' },
      },
    ],
    limitations: ['Pi did not read full papers or search for new ones.'],
  };
}

// Research runs: answers the plan and assess prompts by their opening marker.
export function runFixture(prompt, { needs = true, passage = null, planItems = 1, answer = null, lateNeed = false } = {}) {
  if (prompt.startsWith('RESEARCH RUN · PLAN.')) {
    const anchor = JSON.parse(prompt.split('ANCHOR NODE ID JSON:\n')[1].split('\n')[0]);
    return {
      summary: 'Compare wet and dry sites.',
      strengths: [],
      concerns: [{ text: 'Shade may explain the difference.', nodeIds: [], evidenceIds: [] }],
      recommendations: [
        { type: 'add_node', reason: 'State the claim to test.', caveat: '', nodeIds: [], evidenceIds: [], proposal: { type: 'claim', key: 'water', label: 'Water availability limits cooling', details: '', ...(anchor ? { connectTo: anchor, direction: 'from', relation: 'hypothesis' } : {}) } },
        ...Array.from({ length: planItems - 1 }, (_, i) => ({ type: 'add_node', reason: 'Extra step ' + i, caveat: '', nodeIds: [], evidenceIds: [], proposal: { type: 'note', label: 'Extra note ' + i, details: '', ...(lateNeed && i === planItems - 2 ? { key: 'late' } : {}) } })),
      ],
      limitations: ['Plan only.'],
      evidenceNeeds: needs ? [{ question: 'Why is cooling lower at dry sites?', informs: 'water' }, ...(lateNeed ? [{ question: 'Which dry sites cooled least?', informs: 'late' }] : [])] : [],
    };
  }
  if (prompt.startsWith('RESEARCH RUN · ASSESS.')) {
    const passages = JSON.parse(prompt.split('PASSAGES JSON:\n')[1]);
    return {
      assessments: passages.slice(0, 2).map((p) => ({ passage: passage || p.id, position: 'supports', note: 'Direct observation.', informs: 'water' })),
      answer: answer || `Water availability likely limits cooling [${passages[0].id}].`,
    };
  }
  throw new Error('Unexpected prompt');
}
