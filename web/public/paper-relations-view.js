// Shared, source-inspectable explanations for library and Research connections.
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  node.className = cls || '';
  if (text !== undefined) node.textContent = text;
  return node;
};
export function paperRelationLabel(edge) {
  const dimensions = edge.reasons.filter(reason => reason.kind === 'insight');
  return dimensions.length
    ? dimensions.map(reason => reason.label).join(' · ')
    : 'Shared topics';
}
export function paperRelationSummary(edge) {
  const dimensions = edge.reasons.filter(reason => reason.kind === 'insight');
  if (dimensions.length) return 'Similar saved descriptions of ' + dimensions.slice(0, 3).map(reason => reason.label.toLowerCase()).join(', ') + '.';
  const topics = [...new Set(edge.reasons.map(reason => reason.label))].slice(0, 3);
  return topics.length ? 'Shared topics: ' + topics.join(', ') + '.' : 'Inspect the sources to understand this connection.';
}
export function renderPaperRelation(container, edge, { papers = [], openPaper } = {}) {
  const box = el('section', 'paper-relation');
  box.setAttribute('aria-label', 'Why these papers relate');
  box.dataset.basis = edge.basis;
  box.append(el('p', 'graph-similarity-basis', edge.basis === 'insights'
    ? 'Matching saved insight text. Compare the original sources before drawing a conclusion.'
    : 'Shared topics only. This connection does not establish a shared finding.'));
  const dimensions = edge.reasons.filter(reason => reason.kind === 'insight');
  const topics = edge.reasons.filter(reason => reason.kind !== 'insight');
  if (dimensions.length) {
    const facets = el('div', 'paper-relation-facets');
    for (const reason of dimensions) facets.append(el('span', '', reason.label));
    box.append(facets);
    const preview = el('div', 'paper-relation-preview');
    preview.append(el('h4', '', 'A quick comparison · ' + dimensions[0].label));
    const pair = el('div', 'paper-relation-pair');
    for (const id of [edge.source, edge.target]) {
      const excerpt = dimensions[0].excerpts?.[id];
      if (!excerpt) continue;
      const source = el('div', 'paper-relation-source');
      source.append(el('p', 'graph-evidence-source', papers.find(paper => paper.id === id)?.title || 'Paper'),
        el('blockquote', '', excerpt.length > 240 ? excerpt.slice(0, 237) + '…' : excerpt));
      pair.append(source);
    }
    preview.append(pair); box.append(preview);
    const details = el('details', 'graph-insight-evidence paper-relation-evidence');
    details.append(el('summary', '', 'Inspect all matching excerpts and sources'));
    details.append(el('p', 'paper-relation-note', 'Text overlap is not agreement or a verified citation. Compare both saved insights, then check the original papers.'));
    for (const reason of dimensions) {
      details.append(el('h4', '', reason.label));
      if (reason.terms?.length) details.append(el('p', 'paper-relation-terms', 'Shared terms: ' + reason.terms.slice(0, 6).join(' · ')));
      const pair = el('div', 'paper-relation-pair');
      for (const id of [edge.source, edge.target]) {
        const excerpt = reason.excerpts?.[id];
        if (!excerpt) continue;
        const paper = papers.find(paper => paper.id === id);
        const source = el('div', 'paper-relation-source');
        const title = paper?.title || 'Paper';
        if (openPaper) {
          const link = el('button', 'button ghost paper-relation-source-link', title);
          link.type = 'button';
          link.setAttribute('aria-label', 'Open source paper: ' + title);
          link.onclick = () => openPaper(id);
          source.append(link);
        } else source.append(el('p', 'graph-evidence-source', title));
        const date = reason.sources?.[id]?.createdAt;
        if (date) source.append(el('small', '', 'Saved insight · ' + date.slice(0, 10)));
        source.append(el('blockquote', '', excerpt));
        pair.append(source);
      }
      details.append(pair);
    }
    box.append(details);
  }
  if (topics.length) {
    const tags = el('div', 'paper-relation-topics');
    tags.append(el('span', 'paper-relation-note', 'Shared topics: '));
    const labels = { 'public-tag': 'public tag', 'private-tag': 'private tag', 'shared-tag': 'shared tag', keyword: 'insight keyword' };
    for (const reason of topics.slice(0, 6)) tags.append(el('span', 'paper-relation-topic', reason.label + ' · ' + (labels[reason.kind] || 'topic')));
    if (topics.length > 6) tags.append(el('span', '', '+' + (topics.length - 6) + ' more'));
    box.append(tags);
  }
  container.append(box);
  return box;
}
