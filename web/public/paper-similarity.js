// Local, field-aligned text similarity. These scores express topical overlap,
// never agreement, citation strength, or a calibrated relevance probability.
export const insightDimensions = {
  problem: { label: 'Research problem', weight: .25 },
  method: { label: 'Method', weight: .30 },
  contributions: { label: 'Contributions', weight: .12 },
  results: { label: 'Results', weight: .16 },
  limitations: { label: 'Limitations', weight: .07 },
  takeaways: { label: 'Takeaways', weight: .05 },
  tldr: { label: 'Overview', weight: .05 },
};
const stopwords = new Set(('a an the and or but of for to in on at by with from as is are was were be been being this that these those it its we our their they them you your not no can could may might will would should than then also using used use via into between across within without paper papers study studies research proposed propose proposes approach approaches method methods result results show shows shown demonstrate demonstrates demonstrated novel new based existing previous work works experimental experiments experiment evaluation evaluate evaluated performance improve improves improved improvement significant significantly respectively however therefore which while where when what how has have had do does did such both each more most other only same well through over under about 对 及 与 和 的 了 在 是 为 以 从 本文 研究 方法 结果 提出 通过 进行 一个 一种 可以 以及').split(/\s+/));
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('und', { granularity: 'word' }) : null;
const normalize = value => String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
export function researchTerms(value) {
  const text = normalize(value), words = segmenter
    ? [...segmenter.segment(text)].filter(item => item.isWordLike).map(item => item.segment)
    : (text.match(/[a-z\d]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}/gu) ?? []);
  return words.filter(word => word.length >= 2 && word.length <= 60 && !stopwords.has(word) && !/^\d+$/.test(word));
}
function counts(excerpts) {
  const result = new Map();
  for (const excerpt of excerpts) {
    const words = researchTerms(excerpt);
    for (let i = 0; i < words.length; i++) {
      const word = words[i]; result.set(word, Math.min(3, (result.get(word) || 0) + 1));
      if (i) { const phrase = words[i - 1] + ' ' + word; result.set(phrase, 1); }
    }
  }
  return result;
}

// Callers must enforce permissions and freshness before providing a summary.
// Only bounded excerpts, normalized vectors and provenance are exposed to clients.
export function buildInsightProfiles(papers, insightsFor = () => null) {
  const records = papers.map(paper => {
    const input = insightsFor(paper.id), summary = input?.summary;
    const fields = {};
    if (summary && input.status === 'current') for (const field of Object.keys(insightDimensions)) {
      const values = typeof summary[field] === 'string' ? [summary[field]] : summary[field];
      const excerpts = (Array.isArray(values) ? values : []).filter(value => typeof value === 'string' && value.trim()).slice(0, 6).map(value => value.trim().slice(0, 800));
      if (excerpts.length) fields[field] = { excerpts, counts: counts(excerpts) };
    }
    return { paperId: paper.id, status: input?.status ?? 'missing', createdAt: summary?.createdAt ?? '', version: summary?.fingerprint ?? '', fields };
  });
  for (const field of Object.keys(insightDimensions)) {
    const available = records.filter(record => record.fields[field]), frequency = new Map();
    for (const record of available) for (const term of record.fields[field].counts.keys()) frequency.set(term, (frequency.get(term) || 0) + 1);
    for (const record of available) {
      const data = record.fields[field];
      const candidates = [...data.counts].map(([term, count]) => [term, (1 + Math.log(count)) * (1 + Math.log((available.length + 1) / (frequency.get(term) + 1))) * (term.includes(' ') ? .5 : 1)]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      // Preserve a word budget: rare bigrams must not crowd every shared word
      // out of long, independently worded summaries.
      const weighted = [...candidates.filter(([term]) => !term.includes(' ')).slice(0, 100), ...candidates.filter(([term]) => term.includes(' ')).slice(0, 20)];
      const norm = Math.sqrt(weighted.reduce((sum, [, value]) => sum + value * value, 0));
      data.vector = Object.fromEntries(weighted.map(([term, value]) => [term, Number((value / norm).toFixed(7))]));
      delete data.counts;
    }
  }
  return new Map(records.map(record => [record.paperId, record]));
}

const comparisonCache = new WeakMap();
export function compareInsightProfiles(left, right, { explain = true } = {}) {
  if (!left || !right || left.status !== 'current' || right.status !== 'current') return null;
  let cache = comparisonCache.get(left); if (!cache) comparisonCache.set(left, cache = { values: new WeakMap(), count: 0 });
  const describe = result => !result || !explain ? result : { ...result, dimensions: result.dimensions.map(dimension => {
    const excerpt = data => [...data.excerpts].sort((a, b) => dimension.terms.reduce((sum, term) => sum + Number(normalize(b).includes(term)) - Number(normalize(a).includes(term)), 0))[0].slice(0, 400);
    return { ...dimension, excerpts: { [left.paperId]: excerpt(left.fields[dimension.field]), [right.paperId]: excerpt(right.fields[dimension.field]) },
      sources: { [left.paperId]: { createdAt: left.createdAt, version: left.version }, [right.paperId]: { createdAt: right.createdAt, version: right.version } } };
  }) };
  if (cache.values.has(right)) return describe(cache.values.get(right));
  let score = 0, coverage = 0; const dimensions = [];
  for (const [field, config] of Object.entries(insightDimensions)) {
    const a = left.fields[field], b = right.fields[field]; if (!a || !b) continue;
    coverage += config.weight;
    const shared = Object.keys(a.vector).filter(term => Object.hasOwn(b.vector, term)).map(term => [term, a.vector[term] * b.vector[term]]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const words = new Set(shared.flatMap(([term]) => term.split(' ')));
    if (words.size < 2) continue;
    const similarity = Math.min(1, shared.reduce((sum, [, value]) => sum + value, 0));
    if (similarity < .08) continue;
    score += config.weight * similarity;
    const terms = shared.slice(0, 4).map(([term]) => term);
    dimensions.push({ id: 'insight:' + field, field, label: config.label, kind: 'insight', weight: config.weight * similarity, similarity, terms });
  }
  const result = score >= .04 ? { score, coverage, dimensions: dimensions.sort((a, b) => b.weight - a.weight) } : null;
  // Bound retained comparisons even for a dense 600-paper library.
  if (cache.count < 24) { cache.values.set(right, result); cache.count++; }
  return describe(result);
}
