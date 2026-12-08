import { createResearchGraphView } from './research-graph-view.js?v=10';
import { researchFieldLabels, researchEvidenceLabel } from './research-model.js?v=5';
const el = (tag, cls = '', text) => { const element = document.createElement(tag); element.className = cls; if (text !== undefined) element.textContent = text; return element; };
const button = (text, action) => { const element = el('button', 'button ghost', text); element.type = 'button'; element.addEventListener('click', action); return element; };
export function createResearchExplorer({ host, api, question, paperIds, state, onCapture, onAddPaper, onUseAnswer, onReview, onResults, openPaper }) {
  let active = true, graph, timer, epoch = 0, sheet, inspectorPlaceholder, opener;
  const root = el('section', 'research-explorer'), input = el('textarea'), row = el('div', 'research-explorer-actions'), status = el('p', 'research-retrieval-status'), output = el('div'), answer = el('section', 'research-generated-answer');
  const mobile = () => window.matchMedia('(max-width: 767px)').matches;
  state.view ??= mobile() ? 'papers' : 'graph';
  input.rows = 2; input.maxLength = 800; input.value = state.query ?? question; input.setAttribute('aria-label', 'Question for evidence graph'); input.placeholder = 'Ask a question to explore evidence across your library';
  status.setAttribute('role', 'status');
  const seeds = el('input'); seeds.type = 'checkbox'; seeds.checked = Boolean(state.useSeeds); const seedLabel = el('label', 'research-explorer-seeds'); seedLabel.append(seeds, document.createTextNode('Start from my comparison papers'));
  seeds.addEventListener('change', () => { state.useSeeds = seeds.checked; }); input.addEventListener('input', () => { state.query = input.value; });
  const find = button('Find papers', retrieve); find.classList.add('primary');
  const composer = el('details', 'research-query-editor'), querySummary = el('summary', '', state.result ? 'Refine search' : 'Search your library'); composer.open = !state.result;
  const options = el('details', 'research-search-options'); options.append(el('summary', '', 'Search options'), seedLabel);
  row.append(find); composer.append(querySummary, input, row, options); root.append(composer, status, output, answer); host.append(root);
  const message = text => { if (active) status.textContent = text; };
  async function retrieve() {
    if (!input.value.trim()) { input.focus(); return message('Enter a question first.'); }
    const version = ++epoch; find.disabled = true;
    message('Finding source passages and following concept links…');
    try {
      const result = await api('/api/research/retrieve', { method: 'POST', body: { question: input.value, seedPaperIds: seeds.checked ? paperIds() : [] } });
      if (!active || version !== epoch) return; state.result = result; state.query = result.question; querySummary.textContent = 'Refine search'; querySummary.title = result.question; composer.open = false; onResults?.(); render();
    } catch (error) { message(error.message); } finally { if (active && version === epoch) find.disabled = false; }
  }
  function closeSheet() {
    if (!sheet) return;
    const content = sheet.querySelector('.research-graph-inspector'); if (inspectorPlaceholder && content) inspectorPlaceholder.replaceWith(content);
    inspectorPlaceholder = null; sheet.close(); sheet.remove(); sheet = null; if (opener?.isConnected) opener.focus({ preventScroll: true });
  }
  function showEvidence(inspector) {
    if (!window.matchMedia('(max-width: 1050px)').matches || inspector.closest('.research-graph-dialog')) return;
    if (!sheet) {
      opener = document.activeElement; inspectorPlaceholder = document.createComment('selected evidence'); inspector.replaceWith(inspectorPlaceholder);
      sheet = el('dialog', 'research-evidence-sheet'); sheet.setAttribute('aria-label', 'Read paper evidence');
      const head = el('header', 'research-evidence-head'), body = el('div', 'research-evidence-body');
      head.append(el('strong', '', 'Paper evidence'), button('Back to results', closeSheet)); body.append(inspector); sheet.append(head, body);
      sheet.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
      sheet.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSheet(); } });
      document.body.append(sheet); sheet.showModal();
    }
  }
  function evidenceCard(item) {
    const card = el('article', 'research-retrieved-evidence'); card.dataset.evidenceId = item.id;
    card.append(el('h4', '', `${researchFieldLabels[item.evidence.field]} · ${item.id}`), el('p', 'research-source-status', researchEvidenceLabel(item.evidence.kind)));
    card.append(el('blockquote', '', item.snippet || item.evidence.quote));
    if (item.evidence.source?.page) card.append(el('p', 'muted', `Recorded PDF page ${item.evidence.source.page}`));
    const why = el('details', 'research-evidence-why'); why.append(el('summary', '', 'Why this passage?'), el('p', 'research-path', item.path.length ? 'Linked through ' + item.path.map(step => step.concept).join(' → ') + '. Check this connection in the papers.' : 'Its text matches your question.'));
    const actions = el('div', 'research-explorer-actions'), feedback = el('p', 'research-capture-feedback'); feedback.setAttribute('role', 'status');
    const capture = button('Save passage', () => { if (onCapture(item)) { capture.textContent = 'Passage saved'; capture.disabled = true; feedback.replaceChildren(document.createTextNode('Added to Saved evidence. '), button('Review saved evidence', onReview)); } }); capture.classList.add('primary');
    const extra = el('details', 'research-source-actions'); extra.append(el('summary', '', 'More actions'), button('Add to comparison', () => onAddPaper(item.evidence.paperId)));
    actions.append(capture, button('Read full paper', () => openPaper(item.evidence.paperId))); card.append(why, actions, feedback, extra); return card;
  }
  function render() {
    if (composer.parentElement !== root) root.insertBefore(composer, status);
    closeSheet(); graph?.destroy(); output.replaceChildren();
    renderAnswer();
    const result = state.result; if (!result) return message('Ask a question to find papers and passages from your library.');
    const groups = new Map(); for (const item of result.evidence) { if (!groups.has(item.evidence.paperId)) groups.set(item.evidence.paperId, []); groups.get(item.evidence.paperId).push(item); }
    message(`${groups.size} papers found · Choose one to read its evidence${result.meta.truncated ? ' · Search coverage is limited' : ''}`);
    if (!result.evidence.length) { output.append(el('p', 'muted', 'No evidence found. Try more specific terms, select seed papers, or add current insights. This does not establish a gap in the literature.')); return; }
    const view = el('div', 'research-result-views'); view.setAttribute('role', 'group'); view.setAttribute('aria-label', 'View search results');
    for (const [value, label] of [['papers', 'Papers'], ['graph', 'Graph']]) { const control = button(label, () => { state.view = value; render(); }); control.setAttribute('aria-pressed', String(state.view === value)); control.dataset.resultView = value; view.append(control); }
    const resultControls = el('div', 'research-result-controls'); resultControls.append(view, composer); output.append(resultControls);
    const layout = el('div', 'research-explorer-layout'), map = el('div', 'research-results-map'), paperList = el('div', 'research-result-papers'), inspector = el('aside', 'research-graph-inspector'); inspector.setAttribute('aria-label', 'Selected graph evidence');
    const select = (node, reveal = true) => {
      inspector.replaceChildren(el('h3', '', node.label));
      const items = node.type === 'evidence' ? result.evidence.filter(item => item.id === node.evidenceId) : node.type === 'paper' ? result.evidence.filter(item => item.evidence.paperId === node.paperId) : node.type === 'concept' ? result.evidence.filter(item => item.path.some(step => step.concept === node.label)) : [];
      if (node.type === 'concept') inspector.append(el('p', 'muted', 'A shared saved keyword links these papers. It does not establish agreement or causality.'));
      items.forEach(item => inspector.append(evidenceCard(item)));
      if (!items.length) {
        inspector.append(el('p', 'muted', node.type === 'paper' ? 'This paper is part of the connection, but no passage was selected for this search.' : 'Choose a paper or passage to read its evidence. Links show shared concepts, not agreement.'));
        if (node.type === 'paper') inspector.append(button('Read full paper', () => openPaper(node.paperId)));
      }
      if (reveal && node.type !== 'question') showEvidence(inspector);
    };
    for (const [id, items] of groups) {
      const item = items[0], card = el('article', 'research-result-paper'); card.dataset.paperId = id;
      card.append(el('p', 'research-match', items.some(item => item.match === 'direct') ? 'Matches your question' : 'Related through a shared concept'), el('h3', '', item.title), el('p', 'research-paper-byline', [item.authors, item.year].filter(Boolean).join(' · ')), el('p', 'research-paper-preview', (item.snippet || item.evidence.quote).slice(0, 220)));
      const read = button('Read evidence', () => select({ type: 'paper', label: item.title, paperId: id })); read.classList.add('primary'); card.append(read); paperList.append(card);
    }
    const browse = state.view === 'graph' ? map : paperList; layout.append(browse, inspector); output.append(layout);
    if (state.view === 'graph') {
      const statements = new Map(result.evidence.map(item => [item.id, item.evidence.quote]));
      const model = { ...result.graph, nodes: result.graph.nodes.map(node => node.type === 'evidence' ? { ...node, label: statements.get(node.evidenceId)?.trim() || 'Source excerpt unavailable' } : node) };
      graph = createResearchGraphView(map, model, { onSelect: select, detailsHost: inspector });
    }
    select(result.graph.nodes.find(node => node.id === 'question'), false);
    const technical = el('details', 'research-retrieval-details'); technical.append(el('summary', '', 'How these papers were found'), el('p', 'muted', `${result.evidence.length} passages; ${result.meta.graphExpanded} reached through shared concepts. Current insights are available for ${result.meta.currentInsights} of ${result.meta.papers} papers. Retrieval uses no Pi requests.`)); output.append(technical);
    if (result.canSynthesize) {
      const tokens = result.usage.mode === 'tokens';
      const generate = button(tokens ? 'Generate cited answer' : 'Generate cited answer · 1 Pi request', generateAnswer); generate.disabled = ['queued', 'running'].includes(state.job?.status);
      const allowance = tokens ? `${result.usage.remaining.toLocaleString()} cost units remaining when searched, including grace.` : `Uses 1 Pi request (${result.usage.remaining} remaining when searched). Failed and cancelled requests count.`;
      const ai = el('details', 'research-ai-options'); ai.open = Boolean(state.job); ai.append(el('summary', '', 'Draft an answer with AI (optional)'), generate, el('p', 'muted', `${allowance} Review the draft against its sources.`)); output.append(ai);
    }
  }
  async function generateAnswer() {
    try {
      const result = state.result;
      state.job = await api('/api/research/answers', { method: 'POST', body: { question: result.question, seedPaperIds: seeds.checked ? paperIds() : [] } });
      if (!active) return; render(); poll();
    } catch (error) { message(error.message); }
  }
  function renderAnswer() {
    answer.replaceChildren(); const job = state.job; if (!job) return;
    answer.append(el('h3', '', 'AI working answer · verify its evidence'));
    answer.append(el('p', 'muted', job.question));
    if (['queued', 'running'].includes(job.status)) { answer.append(el('p', '', `Answer ${job.status}…`), button('Cancel AI answer', async () => { try { state.job = await api(`/api/research/answers/${job.id}`, { method: 'DELETE' }); if (active) renderAnswer(); } catch (error) { message(error.message); } })); return; }
    if (job.status !== 'completed') { answer.append(el('p', 'muted', job.message || job.error || `Answer ${job.status}.`)); return; }
    for (const claim of job.answer.claims) {
      const paragraph = el('p', '', claim.text + ' ');
      for (const id of claim.evidenceIds) paragraph.append(button(`[${id}]`, () => { const item = job.retrieval.evidence.find(item => item.id === id); const popup = el('div', 'research-answer-source'); popup.append(evidenceCard(item)); paragraph.replaceChildren(document.createTextNode(claim.text + ' '), popup); }));
      answer.append(paragraph);
    }
    if (job.answer.uncertainties.length) { answer.append(el('h4', '', 'Uncertainties & next checks')); job.answer.uncertainties.forEach(text => answer.append(el('p', 'muted', text))); }
    answer.append(button('Use answer and capture its sources', () => onUseAnswer(job)));
  }
  async function poll() {
    if (!active || !state.job || !['queued', 'running'].includes(state.job.status)) return;
    try { const job = await api(`/api/research/answers/${state.job.id}`); if (!active) return; state.job = job; renderAnswer(); if (!['queued', 'running'].includes(job.status)) { render(); return; } }
    catch (error) { if (active) { message(error.message); state.job = null; answer.replaceChildren(); } return; }
    timer = setTimeout(poll, 900);
  }
  render(); if (state.job) poll();
  if (state.autoRetrieve) { state.autoRetrieve = false; retrieve(); }
  return { destroy() { active = false; epoch++; clearTimeout(timer); closeSheet(); graph?.destroy(); root.remove(); } };
}
