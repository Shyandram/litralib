// Shared by LitraLib and the independent reader. Counts describe saved evidence,
// never confidence, consensus, completeness or a literature gap.
export function evidenceSummary(findings) {
  const current = findings.filter((item) => item.state === 'current');
  const count = (position) =>
    current.filter((item) => item.position === position).length;
  return {
    total: findings.length,
    papers: new Set(findings.map((item) => item.paperId)).size,
    current: current.length,
    changed: findings.length - current.length,
    unresolved: count('unresolved'),
    supports: count('supports'),
    challenges: count('challenges'),
    context: count('context'),
    original: current.filter((item) => item.kind === 'highlight').length,
  };
}
export function reviewAdvice(summary, hasAnswer = false) {
  if (!summary.total)
    return {
      action: 'gather',
      text: 'Start with one passage that bears on your question.',
      label: 'Find evidence',
    };
  if (summary.changed)
    return {
      action: 'changed',
      text: 'Some saved sources changed or are unavailable. Recheck them before using the answer.',
      label: 'Review changed sources',
    };
  if (summary.unresolved)
    return {
      action: 'unresolved',
      text: 'Separate what the paper says from what you think it means.',
      label: 'Assess saved passages',
    };
  if (!summary.original)
    return {
      action: 'original',
      text: 'Your saved evidence has no original-paper highlights. Verify key claims in the papers.',
      label: 'Check original passages',
    };
  if (!summary.challenges)
    return {
      action: 'challenge',
      text: 'No challenging evidence is saved here. Look for limits or counterexamples before generalizing.',
      label: 'Look for counterevidence',
    };
  if (!hasAnswer)
    return {
      action: 'write',
      text: 'Bring the evidence together. State the conditions and what remains uncertain.',
      label: 'Write a working answer',
    };
  return {
    action: 'next',
    text: 'What observation or paper would change your answer?',
    label: 'Plan the next check',
  };
}
export function createEvidenceReview({
  findings,
  hasAnswer,
  onFilter,
  onAction,
}) {
  const summary = evidenceSummary(findings),
    advice = reviewAdvice(summary, hasAnswer);
  const make = (tag, text, cls) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };
  const root = make('section', '', 'evidence-review');
  root.setAttribute('aria-label', 'Evidence check');
  root.append(
    make(
      'strong',
      `Evidence check · ${summary.total} passages · ${summary.papers} papers`,
    ),
  );
  const counts = make('div', '', 'evidence-review-counts');
  for (const [key, label] of [
    ['unresolved', 'Unassessed'],
    ['supports', 'Supports'],
    ['challenges', 'Challenges'],
    ['changed', 'Changed sources'],
  ]) {
    const control = make('button', `${summary[key]} ${label}`);
    control.type = 'button';
    control.dataset.reviewFilter = key;
    control.onclick = () => onFilter(key);
    counts.append(control);
  }
  const next = make('div', '', 'evidence-review-next');
  const control = make('button', advice.label);
  control.type = 'button';
  control.dataset.reviewAction = advice.action;
  control.onclick = () => onAction(advice.action);
  next.append(make('p', advice.text), control);
  root.append(
    counts,
    make(
      'small',
      'Assessment counts use current sources only. These are your judgments, not a confidence score.',
    ),
    next,
  );
  return root;
}
