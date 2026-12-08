// Browser recovery keeps source references, never a second cache of protected excerpts.
export function recoverySnapshot(draft) {
  const copy = structuredClone(draft);
  for (const finding of copy.findings || []) {
    finding.evidence = {...finding.evidence, quote:'', source:null, state:'unverified'};
  }
  return copy;
}
export function recoverEvidence(draft, papers) {
  const copy = recoverySnapshot(draft);
  for (const finding of copy.findings || []) {
    const e = finding.evidence, paper = papers.find(item => item.id === e.paperId);
    const quote = paper?.fields[e.field]?.[e.index];
    e.state = !paper ? 'missing-paper'
      : e.kind === 'insight' && paper.status === 'restricted' ? 'restricted'
      : !quote || paper.versions[e.field] !== e.version || (e.kind === 'insight' && paper.status === 'outdated') ? 'outdated' : 'current';
    if (e.state === 'current') {
      e.quote = quote;
      e.source = paper.fieldSources?.[e.field]?.[e.index] ?? (e.kind === 'abstract' ? paper.source : paper.insightSource);
    }
  }
  return copy;
}
