import { integrated, readerFetch, storageKey } from './runtime.mjs';
import { createEvidenceReview } from './shared/evidence-review.js';
const $ = (id) => document.getElementById(id);
const node = (tag, value, cls) => {
  const element = document.createElement(tag);
  element.textContent = value;
  if (cls) element.className = cls;
  return element;
};
const button = (label, action) => {
  const element = node('button', label);
  element.type = 'button';
  element.onclick = action;
  return element;
};
export class ResearchPanel {
  constructor({
    key,
    currentDocument,
    ensureSynced,
    openSource,
    openSync,
    onContext = () => {},
  }) {
    Object.assign(this, {
      key,
      currentDocument,
      ensureSynced,
      openSource,
      openSync,
      onContext,
    });
    this.record = null;
    this.pending = null;
    this.dirty = false;
    this.retrieval = null;
    this.stage = 'assess';
    for (const stage of ['gather', 'assess', 'write']) {
      const tab = $('research-tab-' + stage);
      tab.onclick = () => this.setStage(stage);
      tab.onkeydown = (event) => {
        const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const stages = ['gather', 'assess', 'write'];
        const index = stages.indexOf(stage);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
            ? 2
            : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
        this.setStage(stages[next]);
        $('research-tab-' + stages[next]).focus();
      };
    }
    $('research-filter').onchange = () => this.applyFilter();
    const act = (operation) => async () => {
      if (this.busy) return;
      this.busy = true;
      $('research-controls').disabled = true;
      $('research-close').disabled = true;
      $('research-dialog').setAttribute('aria-busy', 'true');
      $('research-status').textContent = 'Working…';
      try {
        await operation();
      } catch (error) {
        $('research-status').textContent = error.message;
      } finally {
        this.busy = false;
        $('research-controls').disabled = false;
        $('research-close').disabled = false;
        $('research-dialog').setAttribute('aria-busy', 'false');
      }
    };
    $('research-close').onclick = () => this.close();
    $('research-dialog').addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
    $('research-connect').onclick = () => {
      $('research-dialog').close();
      this.openSync();
    };
    $('research-create').onclick = act(async () => {
      await this.saveDraft();
      const record = await this.request('/workspaces', 'POST', {
        question: $('research-new-question').value,
      });
      this.record = record;
      this.dirty = false;
      await this.list();
      this.render();
      $('research-new-question').value = '';
      $('research-status').textContent =
        'Question saved. Capture a passage to begin.';
    });
    $('research-select').onchange = act(async () => {
      if (!this.leave()) {
        $('research-select').value = this.record?.id || '';
        return;
      }
      this.record = $('research-select').value
        ? await this.request('/workspaces/' + $('research-select').value)
        : null;
      this.dirty = false;
      this.retrieval = null;
      this.render();
    });
    $('research-capture').onclick = act(async () => {
      if (!this.pending || !this.record)
        throw new Error('Choose a research question and a text mark.');
      await this.saveDraft();
      await this.ensureSynced(this.pending.documentId);
      this.record = await this.request(
        `/workspaces/${this.record.id}/evidence`,
        'POST',
        {
          revision: this.record.revision,
          documentId: this.pending.documentId,
          annotationId: this.pending.annotationId,
          annotationUpdatedAt: this.pending.annotationUpdatedAt,
          title: this.pending.title,
          concepts: $('research-concepts')
            .value.split(',')
            .map((value) => value.trim())
            .filter(Boolean),
        },
      );
      this.pending = null;
      this.retrieval = null;
      this.stage = 'assess';
      $('research-filter').value = 'all';
      this.render();
      await this.list();
      $('research-status').textContent =
        'Passage captured as Unresolved. Assess its role yourself.';
    });
    $('research-find').onclick = act(async () => {
      if (!this.record)
        throw new Error('Choose or create a research question.');
      await this.saveDraft();
      this.retrieval = await this.request('/retrieve', 'POST', {
        workspaceId: this.record.id,
      });
      this.setStage('gather');
      this.renderResults();
      $(
        'research-status',
      ).textContent = `Found ${this.retrieval.evidence.length} passages. ${this.retrieval.meta.excluded} outdated or missing sources excluded. No AI request was made.`;
    });
    $('research-save').onclick = act(async () => {
      await this.saveDraft();
      await this.list();
      $('research-status').textContent =
        'Research question and working answer saved.';
    });
    $('research-refresh').onclick = act(async () => {
      if (!this.leave()) return;
      if (this.record)
        this.record = await this.request('/workspaces/' + this.record.id);
      this.dirty = false;
      this.retrieval = null;
      await this.list();
      this.render();
      $('research-status').textContent =
        'Sources and saved question refreshed.';
    });
    $('research-export').onclick = act(async () => {
      if (!this.record) throw new Error('Choose a question.');
      await this.saveDraft();
      const response = await this.fetch(`/workspaces/${this.record.id}/export`);
      const url = URL.createObjectURL(await response.blob());
      const link = node('a', '');
      link.href = url;
      link.download = `research-${this.record.id}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('research-status').textContent = 'Research brief exported.';
    });
    for (const id of ['research-answer', 'research-next'])
      $(id).oninput = () => {
        this.dirty = true;
        this.savedLabel();
        this.renderCitations();
        this.renderReview();
      };
    window.addEventListener('beforeunload', (event) => {
      if (this.dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
  }
  savedLabel() {
    $('research-saved').textContent = this.dirty ? 'Unsaved changes' : 'Saved';
  }
  leave() {
    return !this.dirty || confirm('Discard unsaved research changes?');
  }
  close() {
    if (this.busy) return;
    if (this.leave()) {
      $('research-dialog').close();
      if (this.dirty) {
        this.dirty = false;
        this.record = null;
        this.onContext(null);
      }
      this.savedLabel();
    }
  }
  async fetch(route, method = 'GET', input) {
    if (!this.key())
      throw new Error(
        'Enable Annotation sync to connect a private research workspace.',
      );
    const response = await readerFetch('/api/research' + route, {
      method,
      cache: 'no-store',
      headers: {
        ...(!integrated ? { Authorization: `Bearer ${this.key()}` } : {}),
        ...(input ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Research service unavailable.');
    }
    return response;
  }
  async request(...args) {
    return (await this.fetch(...args)).json();
  }
  async list() {
    if (!this.key()) return;
    const result = await this.request('/workspaces');
    this.workspaces = result.workspaces;
    $('research-select').replaceChildren(
      new Option('Choose a saved question', ''),
      ...result.workspaces.map(
        (item) =>
          new Option(
            `${item.question} (${item.evidenceCount} passages)`,
            item.id,
          ),
      ),
    );
    $('research-select').value = this.record?.id || '';
  }
  async open(annotation) {
    if (this.lastKey !== this.key()) {
      this.record = null;
      this.dirty = false;
      this.retrieval = null;
      this.lastKey = this.key();
    }
    if (annotation) {
      const document = this.currentDocument();
      this.pending = {
        documentId: document.id,
        title: document.name.slice(0, 300),
        annotationId: annotation.id,
        annotationUpdatedAt: annotation.updatedAt || annotation.createdAt,
        quote: annotation.quote,
      };
    }
    if (!$('research-dialog').open) $('research-dialog').showModal();
    $('research-connect').hidden = Boolean(this.key());
    this.renderPending();
    if (!this.key()) {
      this.render();
      $('research-status').textContent =
        'Enable annotation sync first. Only passages you explicitly capture become research evidence.';
      return;
    }
    try {
      await this.list();
      if (!this.record) {
        let saved;
        try {
          saved = localStorage.getItem(storageKey('paper-reader-active-question'));
        } catch {}
        if (this.workspaces.some((item) => item.id === saved))
          this.record = await this.request('/workspaces/' + saved);
      }
      if (this.record && !this.dirty)
        this.record = await this.request('/workspaces/' + this.record.id);
      if (!this.dirty) this.render();
      $('research-status').textContent =
        'Research uses your selected marks. No full-text upload or AI call.';
    } catch (error) {
      $('research-status').textContent = error.message;
    }
  }
  renderPending() {
    $('research-pending').hidden = !this.pending;
    $('research-pending-quote').textContent = this.pending?.quote || '';
    $('research-capture').disabled = !this.pending || !this.record;
  }
  async saveDraft() {
    if (!this.record || !this.dirty) return;
    const assessments = [
      ...$('research-evidence').querySelectorAll('[data-finding]'),
    ].map((card) => ({
      id: card.dataset.finding,
      position: card.querySelector('select').value,
      note: card.querySelector('textarea').value,
    }));
    this.record = await this.request('/workspaces/' + this.record.id, 'PATCH', {
      revision: this.record.revision,
      answer: $('research-answer').value,
      nextSteps: $('research-next').value,
      assessments,
    });
    this.dirty = false;
    this.savedLabel();
    this.renderReview();
    this.renderCitations();
  }
  cite(finding) {
    const citation = `[E:${finding.id}]`;
    if ($('research-answer').value.includes(citation)) {
      this.setStage('write');
      $('research-answer').focus();
      return;
    }
    $('research-answer').value += `${
      $('research-answer').value ? ' ' : ''
    }${citation}`;
    this.dirty = true;
    this.savedLabel();
    this.renderCitations();
    this.setStage('write');
    $('research-answer').focus();
  }
  renderCitations() {
    const container = $('research-citations');
    container.replaceChildren();
    for (const id of new Set(
      [...$('research-answer').value.matchAll(/\[E:([a-f0-9-]+)\]/g)].map(
        (match) => match[1],
      ),
    )) {
      const finding = this.record?.findings.find((item) => item.id === id);
      if (finding)
        container.append(
          button(
            `${finding.source.title} · page ${finding.source.page} (${finding.state})`,
            () => this.jump(finding.source, finding.state),
          ),
        );
    }
  }
  setStage(stage) {
    this.stage = stage;
    for (const name of ['gather', 'assess', 'write']) {
      const selected = name === stage;
      const tab = $('research-tab-' + name);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $('research-stage-' + name).hidden = !selected;
    }
  }
  filter(value) {
    this.setStage('assess');
    $('research-filter').value = value;
    this.applyFilter();
  }
  applyFilter() {
    const value = $('research-filter').value;
    let visible = 0;
    for (const card of $('research-evidence').querySelectorAll(
      '[data-finding]',
    )) {
      const finding = this.record.findings.find(
        (item) => item.id === card.dataset.finding,
      );
      const position = card.querySelector('select').value;
      card.hidden =
        value !== 'all' &&
        (value === 'changed'
          ? finding.state === 'current'
          : finding.state !== 'current' || position !== value);
      if (!card.hidden) visible++;
    }
    $('research-filter-empty').hidden =
      !this.record?.findings.length || visible > 0;
  }
  renderReview() {
    if (!this.record) return;
    const findings = this.record.findings.map((item) => ({
      paperId: item.source.documentId,
      state: item.state,
      kind: 'highlight',
      position:
        $('research-evidence').querySelector(
          `[data-finding="${item.id}"] select`,
        )?.value || item.position,
    }));
    $('research-review').replaceChildren(
      createEvidenceReview({
        findings,
        hasAnswer: Boolean($('research-answer').value.trim()),
        onFilter: (value) => this.filter(value),
        onAction: (action) => {
          if (['changed', 'unresolved'].includes(action)) this.filter(action);
          else if (['write', 'next'].includes(action)) {
            this.setStage('write');
            $(action === 'next' ? 'research-next' : 'research-answer').focus();
          } else {
            this.setStage('gather');
            $('research-status').textContent =
              action === 'challenge'
                ? 'Return to the papers and look for limits or counterexamples. Capture them even when they disagree with your answer.'
                : 'Select a passage in the PDF and choose Add to question.';
          }
        },
      }),
    );
  }
  render() {
    this.renderPending();
    $('research-select').value = this.record?.id || '';
    this.onContext(this.record);
    $('research-empty').hidden = Boolean(this.record) || Boolean(this.pending);
    $('research-create-section').open = !this.record;
    try {
      if (this.record)
        localStorage.setItem(storageKey('paper-reader-active-question'), this.record.id);
    } catch {}
    $('research-current').hidden = !this.record;
    this.savedLabel();
    $('research-results').replaceChildren();
    if (!this.record) return;
    $('research-title').textContent = this.record.question;
    $('research-answer').value = this.record.answer;
    $('research-next').value = this.record.nextSteps;
    this.renderCitations();
    $('research-evidence').replaceChildren();
    if (!this.record.findings.length)
      $('research-evidence').append(
        node(
          'p',
          'No saved evidence yet. Open Notes and choose Use as evidence on a text mark.',
          'empty-panel',
        ),
      );
    for (const finding of this.record.findings) {
      const card = node(
        'article',
        '',
        `research-evidence ${finding.state !== 'current' ? 'stale' : ''}`,
      );
      card.dataset.finding = finding.id;
      card.append(
        node('strong', `${finding.source.title} · page ${finding.source.page}`),
        node('small', `${finding.state} · ${finding.source.kind}`),
        node('blockquote', finding.source.quote),
      );
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Evidence assessment');
      for (const value of ['unresolved', 'supports', 'challenges', 'context'])
        select.add(new Option(value, value));
      select.value = finding.position;
      const interpretation = document.createElement('textarea');
      interpretation.maxLength = 2000;
      interpretation.rows = 2;
      interpretation.value = finding.note;
      interpretation.placeholder =
        'Your interpretation, separate from the quoted passage';
      interpretation.setAttribute('aria-label', 'Evidence interpretation');
      for (const input of [select, interpretation])
        input.oninput = () => {
          this.dirty = true;
          this.savedLabel();
          this.renderReview();
          this.applyFilter();
        };
      const actions = node('div', '', 'research-actions');
      actions.append(
        button('Open PDF source', () =>
          this.jump(finding.source, finding.state),
        ),
        button('Cite in answer', () => this.cite(finding)),
      );
      const interpretationLabel = node('label', 'Your interpretation');
      interpretationLabel.append(interpretation);
      card.append(select, interpretationLabel, actions);
      $('research-evidence').append(card);
    }
    this.renderReview();
    this.applyFilter();
    this.setStage(this.stage);
  }
  async jump(source, state = 'current') {
    if (!this.leave()) return;
    try {
      if (this.dirty) {
        this.record = null;
        this.dirty = false;
      }
      $('research-dialog').close();
      await this.openSource({ ...source, state });
    } catch (error) {
      $('research-dialog').showModal();
      $('research-status').textContent = error.message;
    }
  }
  renderResults() {
    $('research-results').replaceChildren();
    if (!this.retrieval.evidence.length) {
      $('research-results').append(
        node(
          'p',
          'No matching current passages. Capture relevant evidence or add shared concepts before searching again.',
          'empty-panel',
        ),
      );
      return;
    }
    for (const item of this.retrieval.evidence) {
      const card = node('article', '', 'research-result');
      card.append(
        node(
          'strong',
          `[${item.id}] ${item.title} · page ${item.evidence.source.page}`,
        ),
        node(
          'small',
          item.match === 'graph'
            ? `Connected through ${item.path
                .map((step) => step.concept)
                .join(' → ')}`
            : 'Matching saved passage',
        ),
        node('blockquote', item.snippet),
      );
      const finding = this.record.findings.find(
        (finding) => finding.id === item.evidence.source.findingId,
      );
      const actions = node('div', '', 'research-actions');
      actions.append(
        button('Open PDF source', () => this.jump(item.evidence.source)),
        button('Cite in answer', () => this.cite(finding)),
      );
      card.append(actions);
      $('research-results').append(card);
    }
  }
}
