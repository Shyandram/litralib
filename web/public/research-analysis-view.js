import {
  analysisFingerprint,
  analysisPrerequisites,
  applyAnalysisRecommendation,
} from './research-analysis-model.js?v=3';
const el = (tag, text = '', cls = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
};
const button = (text, action) => {
  const b = el('button', text, 'button ghost');
  b.type = 'button';
  b.onclick = action;
  return b;
};
// Review critiques an existing map; design guides how to study a starting question, claim or idea.
const modes = {
  review: {
    dialog: 'Pi structure and argument review',
    title: 'Structure & arguments',
    notice:
      'Saves your current map, then Pi reviews its structure, node text and permitted evidence excerpts in one model call. Suggestions require your review.',
    focus: 'Review focus (optional)',
    placeholder: '',
    start: 'Analyze with Pi · 1 request',
    idle: 'Review the overall structure, assumptions, counterarguments and evidence gaps.',
    sections: ['Overall review', 'What works', 'Questions and argument gaps', 'Proposed changes'],
    empty: 'No canvas edits recommended.',
  },
  design: {
    dialog: 'Pi research design guide',
    title: 'Research design',
    notice:
      'Saves your current map, then uses one model call to propose a sharper question, testable claims, competing explanations, planned experiments, evidence to look for and next checks.',
    focus: 'Design brief (optional)',
    placeholder:
      'What do you want to find out? What data, equipment, time or skills do you have?',
    start: 'Design with Pi · 1 request',
    idle: 'Pi proposes design steps you accept one at a time. Nothing changes until you accept a step and Save.',
    sections: ['Design overview', 'Already defined', 'Design risks to resolve', 'Proposed design steps'],
    empty: 'No design steps proposed.',
  },
  // A first storyline from the map's question, papers and kept passages; each line is accepted one at a time.
  draft: {
    dialog: 'Draft from my papers',
    title: 'Draft from my papers',
    notice:
      'Saves your current map, then uses one model call to propose a first storyline from its question, papers and saved passages. Pi proposes a motivation, challenge, claim, approach, planned experiments and a working answer.',
    focus: 'Anything to steer the draft? (optional)',
    placeholder: 'For example: the venue, the angle you want, or what to leave out.',
    start: 'Draft from my papers · 1 request',
    idle: 'Pi proposes storyline lines you accept one at a time. Nothing changes until you accept a line and Save.',
    sections: ['Storyline overview', 'What your papers support', 'Gaps in support', 'Proposed storyline'],
    empty: 'No storyline lines proposed.',
  },
  // A budgeted research run: Pi plans, the server searches the library, Pi assesses what it found.
  run: {
    dialog: 'Pi research run',
    title: 'Research run',
    notice:
      'Saves your current map, then reserves up to two model calls. Pi plans the study and names evidence questions, LitraLib searches your library for them, and Pi assesses the passages and drafts an answer. Review the resulting proposals one at a time. Unused reservations are released.',
    focus: 'What should Pi investigate? (optional)',
    placeholder: 'For example: what would distinguish water limits from shade effects?',
    start: 'Run research · up to 2 Pi requests',
    idle: 'Pi plans, searches your library and assesses what it finds. Nothing changes until you accept items and Save.',
    sections: ['Run summary', 'Already defined', 'Risks to resolve', 'Proposed steps and evidence'],
    empty: 'No steps proposed.',
  },
  // A saved proposal set from one of the person's own AI tools; it is reviewed here but cannot be re-run.
  agent: {
    dialog: 'Agent proposals',
    title: 'Agent proposals',
    notice: 'Suggestions from one of your AI tools. Accepting an item changes only your unsaved draft; Save keeps it. Suggested text and evidence notes are not verified; check each against its source.',
    focus: '', placeholder: '', start: '', idle: '',
    sections: ['Summary', 'Strengths', 'Concerns', 'Proposed changes'],
    empty: 'No changes proposed.',
  },
};
const setModes = { 'pi-design': 'design', 'pi-review': 'review', 'pi-run': 'run', agent: 'agent', watch: 'agent' };
const stepStates = { pending: 'waiting', running: 'in progress', done: 'done', skipped: 'skipped', failed: 'failed', cancelled: 'cancelled' };
const STALE_SET = 'These proposals are out of date because the saved map changed. Dismiss them or ask for new ones.';
const anchorTypes = ['question', 'claim', 'idea', 'experiment', 'statement'];
const typeLabels = {
  add_node: 'Add a node',
  remove_node: 'Remove a node',
  revise_node: 'Revise a node',
  merge_nodes: 'Merge nodes',
  add_edge: 'Add a relationship',
  remove_edge: 'Remove a relationship',
  add_evidence: 'Keep a passage as evidence',
};
const assessments = { supports: 'Supports', challenges: 'Challenges', context: 'Context', unresolved: 'Unresolved' };
export function createResearchAnalysisView({
  api,
  getDraft,
  getNodeLabels = () => new Map(),
  prepare,
  applyDraft,
  inspect,
  onProposalsChanged = () => {},
  host = document.body,
}) {
  let job,
    baseline,
    baselineLabels,
    expected,
    timer,
    capabilities,
    epoch = 0,
    disposed = false,
    pending = false,
    applying = false,
    message = '';
  let mode = 'review',
    set = null,
    lastRunSteps = null;
  // Items accepted into the current draft; they are recorded on their sets only after the map is saved.
  const draftAccepts = new Map();
  const remember = (setId, item, edit) => {
    if (setId) draftAccepts.set(`${setId}:${item.id}`, { setId, itemId: item.id, created: edit.createdKey ? { key: edit.createdKey, nodeId: edit.selected } : null });
  };
  const adopted = new Set(),
    dismissed = new Set(),
    created = new Map(),
    adoptedNodes = new Map();
  const dialog = el('dialog', '', 'map-analysis-dialog');
  const heading = el('div', '', 'map-analysis-heading'),
    title = el('h2', ''),
    close = button('Close', () => dialog.close());
  heading.append(title, close);
  const switcher = el('div', '', 'map-analysis-modes');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Pi assistance');
  const modeButtons = {
    draft: button('Draft from my papers', () => setMode('draft')),
    design: button('Design guide', () => setMode('design')),
    run: button('Research run', () => setMode('run')),
    review: button('Structure review', () => setMode('review')),
  };
  switcher.append(modeButtons.draft, modeButtons.design, modeButtons.run, modeButtons.review);
  const notice = el('p');
  const anchor = el('select');
  const anchorLabel = el('label', 'Design from', 'map-analysis-anchor');
  anchorLabel.append(anchor);
  const focus = el('textarea');
  focus.rows = 2;
  const focusLabel = el('label', '');
  const focusText = document.createTextNode('');
  focusLabel.append(focusText, focus);
  const actions = el('div', '', 'map-analysis-actions'),
    start = Object.assign(button('', launch), { className: 'button primary' }),
    cancel = button('Cancel analysis', cancelJob);
  const status = el('p');
  status.setAttribute('role', 'status');
  const scope = el(
    'p',
    'Reports are kept in this map\'s inbox for 30 days. Accepted edits become an unsaved map draft; Save keeps them. Pi suggestions are interpretations, not verified findings.',
    'map-analysis-scope',
  );
  const output = el('div', '', 'map-analysis-output');
  actions.append(start, cancel);
  dialog.append(heading, switcher, notice, anchorLabel, focusLabel, actions, status, scope, output);
  host.append(dialog);
  function anchorOptions(selectedId = anchor.value) {
    const d = getDraft();
    const options = [new Option('Whole map', '')];
    if (d.canvas?.includeLegacy !== false && d.question)
      options.push(new Option('Question: ' + d.question, 'question'));
    for (const n of d.canvas?.nodes || [])
      if (anchorTypes.includes(n.type))
        options.push(new Option(`${n.type[0].toUpperCase() + n.type.slice(1)}: ${n.label}`, n.id));
    anchor.replaceChildren(...options);
    anchor.value = options.some((o) => o.value === selectedId) ? selectedId : '';
  }
  // Switching modes keeps a finished report visible only for the mode that produced it.
  function setMode(value) {
    if (pending || isRunning() || !modes[value]) return;
    mode = value;
    const m = modes[mode];
    dialog.setAttribute('aria-label', m.dialog);
    title.textContent = m.title;
    notice.textContent = m.notice;
    focusText.textContent = m.focus;
    focus.setAttribute('aria-label', m.focus);
    focus.placeholder = m.placeholder;
    focus.maxLength = mode === 'review' ? 800 : 1000;
    start.textContent = m.start;
    anchorLabel.hidden = !['design', 'run'].includes(mode);
    anchorLabel.firstChild.textContent = mode === 'run' ? 'Investigate from' : 'Design from';
    for (const part of [switcher, focusLabel, actions]) part.hidden = mode === 'agent';
    for (const [key, b] of Object.entries(modeButtons))
      b.setAttribute('aria-pressed', String(key === mode));
    if (mode === 'design' || mode === 'run') anchorOptions();
    render();
  }
  const isRunning = () => job && ['queued', 'running'].includes(job.status);
  const stale = () =>
    Boolean(expected && analysisFingerprint(getDraft()) !== expected);
  const labels = () => {
    const d = baseline || getDraft();
    const map = new Map([
      ['question', d.question],
      ['answer', 'Working answer'],
      ['next', 'Next check'],
    ]);
    for (const [id, label] of baselineLabels || getNodeLabels())
      map.set(id, label);
    for (const n of d.canvas?.nodes || []) map.set(n.id, n.label);
    for (const q of d.subquestions) map.set(q.id, q.text);
    for (const f of d.findings) {
      map.set(f.id, f.evidence.source?.title || 'Saved evidence');
      map.set('source:' + f.id, f.evidence.source?.title || 'Source');
    }
    for (const id of d.paperIds)
      if (!map.has('paper:' + id)) map.set('paper:' + id, 'Library paper');
    return map;
  };
  const proposed = (key) =>
    job?.analysis?.recommendations.find((r) => r.proposal.key === key)?.proposal
      .label;
  const name = (id) =>
    id?.startsWith('new:')
      ? created.has(id.slice(4))
        ? labels().get(created.get(id.slice(4))) || proposed(id.slice(4)) || 'Proposed step'
        : 'Proposed: ' + (proposed(id.slice(4)) || 'earlier step')
      : labels().get(id) || 'Research node';
  function references(item, parent) {
    const row = el('div', '', 'map-analysis-references');
    for (const id of new Set([
      ...(item.nodeIds || []),
      ...(item.evidenceIds || []),
    ]))
      row.append(
        button('Inspect: ' + name(id), () => {
          dialog.close();
          inspect(id);
        }),
      );
    if (row.childElementCount) parent.append(row);
  }
  function preview(item, card) {
    const p = item.proposal,
      d = baseline || getDraft();
    const originals = p.nodeIds || (p.nodeId ? [p.nodeId] : []);
    for (const id of originals) {
      const n = d.canvas?.nodes.find((n) => n.id === id);
      if (n) {
        const details = el('details');
        details.append(
          el('summary', 'Current ' + n.type + ': ' + n.label),
          el('p', n.details || 'No additional text.'),
        );
        if (n.interpretation)
          details.append(el('p', 'Interpretation: ' + n.interpretation));
        card.append(details);
      }
    }
    if (item.type === 'add_evidence') {
      // Show the exact passage LitraLib re-read from the source, so the person judges the evidence, not the agent's summary.
      card.append(
        el('blockquote', p.quote, 'map-analysis-quote'),
        el('p', `From ${p.paperTitle || 'a library paper'} · ${p.kind} · suggested assessment: ${assessments[p.position] || p.position}`, 'map-analysis-source'),
      );
      // Name who wrote the note: one of the person's own AI tools, or Pi.
      if (p.note) card.append(el('p', (set?.source.kind === 'agent' ? `Agent note (${set.source.name}): ` : 'Pi note: ') + p.note));
      if (p.connectTo) card.append(el('p', `${name(p.connectTo)} → ${p.relation} → this passage`));
      return;
    }
    if (p.label)
      card.append(el('h4', (p.type ? p.type + ': ' : 'Proposed: ') + p.label));
    if (p.details || (item.type === 'revise_node' && p.details !== undefined))
      card.append(
        el('p', p.details || '(Clear node details)', 'map-analysis-proposed'),
      );
    if (item.type === 'remove_node')
      card.append(
        el(
          'p',
          'Remove this custom node and its map connections. Saved paper evidence is kept.',
        ),
      );
    if (item.type === 'merge_nodes')
      card.append(
        el(
          'p',
          'The first node is retained. Connections are rewired and the complete original notes are kept in its details.',
        ),
      );
    if (p.connectTo)
      card.append(
        el(
          'p',
          p.direction === 'to'
            ? `${p.label} → ${p.relation} → ${name(p.connectTo)}`
            : `${name(p.connectTo)} → ${p.relation} → ${p.label}`,
        ),
      );
    if (item.type === 'add_edge')
      card.append(
        el('p', `${name(p.source)} → ${p.relation} → ${name(p.target)}`),
      );
    if (item.type === 'remove_edge') {
      const e = d.canvas?.edges.find((e) => e.id === p.edgeId);
      if (e)
        card.append(
          el('p', `${name(e.source)} → ${e.relation} → ${name(e.target)}`),
        );
    }
  }
  function render() {
    if (disposed) return;
    if (set && mode === 'agent') title.textContent = set.source.kind === 'watch' ? 'New paper for this map' : `Proposal from ${set.source.name}`;
    const outdated = stale() || job?.status === 'invalidated' || set?.state === 'stale';
    start.disabled =
      pending ||
      Boolean(isRunning()) ||
      !capabilities?.canAnalyze ||
      !capabilities?.runtimeAvailable ||
      (capabilities?.usage.mode !== 'tokens' && capabilities.usage.remaining < (mode === 'run' ? 2 : 1));
    cancel.hidden = !isRunning();
    cancel.disabled = pending;
    focus.disabled = anchor.disabled = pending || Boolean(isRunning());
    for (const b of Object.values(modeButtons))
      b.disabled = pending || Boolean(isRunning());
    status.textContent = outdated
      ? set ? STALE_SET : 'This map or its sources changed. Analyze the current saved map before accepting more edits.'
      : message ||
        (job
          ? ({ design: 'Design guidance ', draft: 'Storyline draft ', run: 'Research run ', agent: 'Proposal ' }[job.mode] || 'Analysis ') + job.status + '.'
          : modes[mode].idle);
    if (!capabilities?.canAnalyze && capabilities)
      status.textContent =
        'Pi question access is required for analysis. You can continue editing the map.';
    else if (capabilities?.canAnalyze && !capabilities.runtimeAvailable)
      status.textContent = capabilities.runtimeMessage;
    else if (!job && capabilities)
      status.textContent += ` ${capabilities.usage.remaining.toLocaleString()} ${capabilities.usage.unit ?? 'requests'} remaining.`;
    output.replaceChildren();
    if (job?.kind === 'run' || set?.source.kind === 'pi-run') {
      const steps = job?.kind === 'run' ? job.steps : lastRunSteps;
      if (steps?.length) {
        const list = el('ol', '', 'map-run-steps');
        for (const step of steps) list.append(el('li', `${step.label} · ${stepStates[step.status] || step.status}${step.detail ? ' · ' + step.detail : ''}`));
        output.append(list);
      }
      if (job?.kind === 'run') return;
    }
    if (job?.status === 'completed' && !set && job.analysis && !job.proposalSetId)
      status.textContent += ' This report could not be kept in the inbox; it stays in this tab only.';
    if (!job?.analysis || (job.mode || 'review') !== mode) return;
    const report = job.analysis;
    if (set?.state === 'stale' && Object.values(set.items).includes('pending'))
      output.append(button('Dismiss all', dismissAll));
    const [overview, strengthsTitle, concernsTitle, changesTitle] = modes[mode].sections;
    output.append(el('h3', overview), el('p', report.summary));
    for (const [title, items] of [
      [strengthsTitle, report.strengths],
      [concernsTitle, report.concerns],
    ]) {
      if (mode === 'agent' && !items.length) continue;
      output.append(el('h3', title));
      if (!items.length)
        output.append(el('p', 'No items proposed in this review.'));
      for (const item of items) {
        const card = el('section', '', 'map-analysis-observation');
        card.append(el('p', item.text));
        references(item, card);
        output.append(card);
      }
    }
    output.append(el('h3', changesTitle));
    if (!report.recommendations.length)
      output.append(el('p', modes[mode].empty));
    report.recommendations.forEach((item, index) => {
      const card = el('article', '', 'map-analysis-recommendation');
      card.dataset.recommendationId = item.id;
      card.append(
        el('h3', mode === 'design' || mode === 'draft' ? `Step ${index + 1} · ${typeLabels[item.type]}` : typeLabels[item.type]),
        el('p', item.reason),
      );
      preview(item, card);
      const waiting = analysisPrerequisites(item).filter((key) => !created.has(key));
      if (analysisPrerequisites(item).length)
        card.append(
          el(
            'p',
            waiting.length
              ? 'Builds on ' + waiting.map((key) => '“' + (proposed(key) || 'an earlier step') + '”').join(' and ') + '. Accept that step first.'
              : 'Builds on a step you accepted.',
            'map-analysis-prerequisite',
          ),
        );
      if (item.caveat) card.append(el('p', 'Consider: ' + item.caveat));
      references(item, card);
      if (adopted.has(item.id)) {
        card.append(
          el('p', 'Accepted into draft · Save the map to keep this edit.'),
        );
        const nodeId = adoptedNodes.get(item.id);
        if (nodeId && (mode === 'design' || mode === 'draft'))
          card.append(
            button('Open in map', () => {
              dialog.close();
              inspect(nodeId);
            }),
          );
      }
      else if (dismissed.has(item.id))
        card.append(el('p', 'Dismissed · the map was not changed.'));
      else {
        const row = el('div', '', 'map-analysis-actions');
        const accept = button(
          item.type === 'remove_node' || item.type === 'remove_edge'
            ? 'Accept removal into draft'
            : 'Accept into draft',
          () => acceptItem(item),
        );
        accept.disabled = pending || outdated || waiting.length > 0;
        const dismiss = button('Dismiss', () => dismissItem(item));
        dismiss.disabled = pending;
        row.append(accept, dismiss);
        card.append(row);
      }
      output.append(card);
    });
    if (mode === 'agent' && !report.limitations.length) return;
    const limitations = el('section');
    limitations.append(el('h3', 'Scope and uncertainty'));
    for (const line of report.limitations) limitations.append(el('p', line));
    output.append(limitations);
  }
  // Records an item's status on its saved proposal set, when there is one.
  async function recordStatus(setId, item, status, createdNode) {
    if (!setId) return null;
    const result = await api(`/api/research/proposals/${setId}/items/${item.id}`, {
      method: 'PATCH',
      body: { status, ...(createdNode ? { created: createdNode } : {}) },
    });
    onProposalsChanged();
    return result;
  }
  async function dismissAll() {
    if (pending || !set) return;
    const version = epoch;
    pending = true;
    render();
    try {
      set = { ...(await api('/api/research/proposals/' + set.id, { method: 'DELETE' })), state: set.state };
      for (const [itemId, itemStatus] of Object.entries(set.items)) if (itemStatus === 'dismissed') dismissed.add(itemId);
      onProposalsChanged();
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) { pending = false; render(); }
    }
  }
  async function dismissItem(item) {
    if (pending) return;
    if (!set) {
      // An in-tab Pi report stays the authority: dismiss at once and keep the inbox copy in step in the background.
      dismissed.add(item.id);
      render();
      void recordStatus(job?.proposalSetId, item, 'dismissed').catch(() => {});
      return;
    }
    const version = epoch;
    pending = true;
    render();
    try {
      await recordStatus(set.id, item, 'dismissed');
      if (version === epoch) dismissed.add(item.id);
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) { pending = false; render(); }
    }
  }
  // Saved sets are re-checked on the server first, so another tab cannot accept the same item twice.
  async function acceptSetItem(item) {
    const version = epoch, fingerprint = expected;
    pending = true;
    render();
    try {
      const fresh = await api('/api/research/proposals/' + set.id);
      if (disposed || version !== epoch) return;
      set = fresh;
      if (fresh.state !== 'current') { message = STALE_SET; return; }
      if (fresh.items[item.id] !== 'pending') {
        (fresh.items[item.id] === 'accepted' ? adopted : dismissed).add(item.id);
        message = 'This proposal was already resolved in another tab.';
        return;
      }
      if (analysisFingerprint(getDraft()) !== fingerprint) throw new Error('The draft changed while checking this proposal. Reopen the proposal to continue.');
      for (const [key, nodeId] of Object.entries(fresh.created || {})) created.set(key, nodeId);
      const edit = applyAnalysisRecommendation(getDraft(), ['agent', 'watch'].includes(set.source.kind) ? { ...item, agentName: set.source.name } : item, undefined, created);
      applying = true;
      try { applyDraft(edit.draft, edit.selected); } finally { applying = false; }
      remember(set.id, item, edit);
      expected = analysisFingerprint(getDraft());
      if (edit.createdKey) created.set(edit.createdKey, edit.selected);
      if (edit.selected) adoptedNodes.set(item.id, edit.selected);
      adopted.add(item.id);
      message = 'Suggestion accepted into the draft. Save the map to keep it.';
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) { pending = false; render(); }
    }
  }
  async function acceptItem(item) {
    if (
      pending ||
      stale() ||
      job?.status !== 'completed' ||
      adopted.has(item.id)
    )
      return;
    if (set) return acceptSetItem(item);
    const version = epoch,
      fingerprint = expected;
    pending = true;
    render();
    try {
      const fresh = await api('/api/research/analyses/' + job.id);
      if (disposed || version !== epoch) return;
      if (fresh.status !== 'completed') {
        job = fresh;
        message =
          fresh.message || fresh.error || 'Analysis is no longer available.';
        return;
      }
      if (analysisFingerprint(getDraft()) !== fingerprint)
        throw new Error(
          'The draft changed while checking this suggestion. Analyze the current map again.',
        );
      if (fresh.proposalSetId) {
        const saved = await api('/api/research/proposals/' + fresh.proposalSetId);
        if (disposed || version !== epoch) return;
        if (saved.items[item.id] !== 'pending') {
          (saved.items[item.id] === 'accepted' ? adopted : dismissed).add(item.id);
          message = 'This proposal was already resolved in another tab.';
          return;
        }
      }
      const edit = applyAnalysisRecommendation(getDraft(), item, undefined, created);
      applying = true;
      try {
        applyDraft(edit.draft, edit.selected);
      } finally {
        applying = false;
      }
      expected = analysisFingerprint(getDraft());
      if (edit.createdKey) created.set(edit.createdKey, edit.selected);
      if (edit.selected) adoptedNodes.set(item.id, edit.selected);
      adopted.add(item.id);
      message = 'Suggestion accepted into the draft. Save the map to keep it.';
      remember(job.proposalSetId, item, edit);
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) {
        pending = false;
        render();
      }
    }
  }
  async function pollRun(version) {
    try {
      const result = await api('/api/research/runs/' + job.id);
      if (disposed || epoch !== version) return;
      job = { ...result, kind: 'run' };
      lastRunSteps = result.steps;
      message = result.error || '';
      if (isRunning()) timer = setTimeout(() => pollRun(version), document.hidden ? 5000 : 800);
      else if (result.status === 'completed' && result.proposalSetId) {
        onProposalsChanged();
        // Show the results only if the person is still looking at the panel; otherwise they wait in the inbox.
        if (dialog.open) {
          await openSet(result.proposalSetId);
          return;
        }
        message = 'Research run finished. Its proposals are waiting in this map\'s inbox.';
      } else if (result.status === 'cancelled') message = 'Research run cancelled. Requests already made still count toward Pi usage.';
    } catch (error) {
      if (epoch === version) message = error.message + ' Close and reopen the panel to check this run again.';
    }
    if (epoch === version) render();
  }
  async function poll(version) {
    if (job?.kind === 'run') return pollRun(version);
    try {
      const result = await api('/api/research/analyses/' + job.id);
      if (disposed || epoch !== version) return;
      job = result;
      message = result.error || result.message || '';
      if (result.proposalSetId) onProposalsChanged();
      if (isRunning())
        timer = setTimeout(() => poll(version), document.hidden ? 5000 : 1200);
      else {
        const current = await api('/api/research/analyses');
        if (version === epoch) capabilities = current;
      }
    } catch (error) {
      if (epoch !== version) return;
      message =
        error.message +
        ' Close and reopen Pi review to retry checking this analysis.';
    }
    if (epoch === version) render();
  }
  async function launch() {
    if (
      pending ||
      isRunning() ||
      !capabilities?.canAnalyze ||
      !capabilities?.runtimeAvailable
    )
      return;
    const version = ++epoch;
    pending = true;
    render();
    try {
      if (!(await prepare())) return;
      if (disposed || version !== epoch) return;
      baseline = structuredClone(getDraft());
      baselineLabels = getNodeLabels();
      expected = analysisFingerprint(baseline);
      adopted.clear();
      dismissed.clear();
      created.clear();
      adoptedNodes.clear();
      set = null;
      output.replaceChildren();
      if (mode === 'run') {
        const run = await api('/api/research/runs', {
          method: 'POST',
          body: { workspaceId: baseline.id, revision: baseline.revision, brief: focus.value, ...(anchor.value ? { anchorId: anchor.value } : {}) },
        });
        job = { ...run, kind: 'run' };
        lastRunSteps = run.steps;
      } else
        job = await api('/api/research/analyses', {
          method: 'POST',
          body: {
            workspaceId: baseline.id,
            revision: baseline.revision,
            focus: focus.value,
            ...(mode === 'design'
              ? { mode, ...(anchor.value ? { anchorId: anchor.value } : {}) }
              : mode === 'draft' ? { mode } : {}),
          },
        });
      if (disposed || version !== epoch) return;
      message = '';
      if (isRunning()) timer = setTimeout(() => poll(version), 500);
    } catch (error) {
      if (version === epoch) {
        message = error.message;
        job = null;
        expected = null;
      }
    } finally {
      if (version === epoch) {
        pending = false;
        render();
      }
    }
  }
  async function cancelJob() {
    if (!job || pending) return;
    const version = epoch;
    pending = true;
    clearTimeout(timer);
    render();
    try {
      const isRun = job.kind === 'run';
      const result = await api((isRun ? '/api/research/runs/' : '/api/research/analyses/') + job.id, {
        method: 'DELETE',
      });
      if (version === epoch) {
        job = isRun ? { ...result, kind: 'run' } : result;
        message =
          'Analysis cancelled. Accepted requests still count toward Pi usage.';
      }
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) {
        pending = false;
        render();
      }
    }
  }
  async function openSet(id) {
    const version = ++epoch;
    clearTimeout(timer);
    pending = true;
    if (!dialog.open) dialog.showModal();
    render();
    try {
      const value = await api('/api/research/proposals/' + id);
      if (disposed || version !== epoch) return;
      set = value;
      adopted.clear(); dismissed.clear(); created.clear(); adoptedNodes.clear();
      for (const [itemId, itemStatus] of Object.entries(value.items)) {
        if (itemStatus === 'accepted') adopted.add(itemId);
        if (itemStatus === 'dismissed') dismissed.add(itemId);
      }
      for (const [key, nodeId] of Object.entries(value.created || {})) created.set(key, nodeId);
      for (const entry of draftAccepts.values())
        if (entry.setId === value.id) {
          adopted.add(entry.itemId);
          if (entry.created) created.set(entry.created.key, entry.created.nodeId);
        }
      job = { id: value.id, status: 'completed', mode: setModes[value.source.kind] || 'agent', analysis: value.report };
      baseline = structuredClone(getDraft());
      baselineLabels = getNodeLabels();
      expected = analysisFingerprint(baseline);
      message = value.state === 'current' ? '' : STALE_SET;
      pending = false;
      setMode(job.mode);
    } catch (error) {
      if (version === epoch) message = error.message;
    } finally {
      if (version === epoch) { pending = false; render(); }
    }
  }
  async function open(options = {}) {
    if (disposed) return;
    if (options.proposalSetId) return openSet(options.proposalSetId);
    if (mode === 'agent' && !pending) {
      set = job = baseline = expected = null;
      output.replaceChildren();
      setMode(options.mode || 'review');
    }
    if (options.mode && !isRunning() && !pending) {
      setMode(options.mode);
      if (options.mode === 'design' || options.mode === 'run') anchorOptions(options.anchorId || '');
    } else if (mode === 'design' || mode === 'run') anchorOptions();
    if (!dialog.open) dialog.showModal();
    render();
    const version = epoch;
    try {
      const value = await api('/api/research/analyses');
      if (version !== epoch || disposed) return;
      capabilities = value;
      if (isRunning()) {
        clearTimeout(timer);
        void poll(version);
      }
    } catch (error) {
      if (version === epoch) message = error.message;
    }
    if (version === epoch) render();
  }
  function reset() {
    epoch++;
    clearTimeout(timer);
    if (isRunning())
      void api((job.kind === 'run' ? '/api/research/runs/' : '/api/research/analyses/') + job.id, { method: 'DELETE' }).catch(
        () => {},
      );
    job = baseline = expected = capabilities = baselineLabels = set = lastRunSteps = null;
    draftAccepts.clear();
    adopted.clear();
    dismissed.clear();
    created.clear();
    adoptedNodes.clear();
    pending = false;
    message = '';
    focus.value = '';
    setMode('review');
    output.replaceChildren();
    status.textContent = '';
    dialog.close();
  }
  setMode('review');
  return {
    open,
    // Called after the map is saved: the accepted items are now part of the saved map.
    async committed() {
      const entries = [...draftAccepts.values()];
      draftAccepts.clear();
      await Promise.all(entries.map((entry) => api(`/api/research/proposals/${entry.setId}/items/${entry.itemId}`, { method: 'PATCH', body: { status: 'accepted', saved: true, ...(entry.created ? { created: entry.created } : {}) } }).catch(() => {})));
      if (entries.length) onProposalsChanged();
    },
    changed() {
      if (!applying) render();
    },
    reset,
    destroy() {
      reset();
      disposed = true;
      dialog.remove();
    },
  };
}
