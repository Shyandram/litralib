// Checks that a magazine issue can be traced: every quote is on its page, every number stands in the evidence beside
// it, derived values and counts are worked out again, and figures exist. It proves where a statement came from, not
// that it was understood correctly; an editor still reads the issue. Numbers written as words are not checked.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const MIN_QUOTE = 20;
const DASHES = /[\u00ad\u2010-\u2015\u2212\-]/g;
const squash = (value) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(DASHES, '');
// A number starts where no letter or digit touches it (DINOv2 has none); a unit may follow it directly (4x, 12ms, 5M).
const NUMBER = /(?<![\p{L}\p{N}]|[\p{L}\p{N}]\.)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gu;
const LABELS = /\b(?:Figures?|Fig\.|Tables?|Sections?)\s+\d+\b|(?<![\p{L}\p{N}.])[1-4]D\b/gu;
const DATES = /\b(?:\d{1,2}\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{4})?\b/g;
const numbersIn = (text) => (text.normalize('NFKC').match(NUMBER) ?? []).map((item) => item.replaceAll(',', ''));
// Finds a quote in a text, ignoring spaces and dashes. "cut" means it was found only where it starts or ends inside a
// number, or where ignoring spaces and dashes changes a number: "6" out of 64, "1.4" out of 31.4.
const letters = (text) => {
  const kept = [];
  for (let at = 0; at < text.length; at++) if (!/\s/.test(text[at]) && !text[at].match(DASHES)) for (const char of text[at].toLowerCase()) kept.push([char, at]);
  return { text: kept.map(([char]) => char).join(''), at: kept.flatMap(([char, index]) => Array(char.length).fill(index)) };
};
function findQuote(source, quote) {
  const raw = source.normalize('NFKC'), page = letters(raw), wanted = letters(quote.normalize('NFKC')).text, numbers = numbersIn(quote).join(' ');
  let cut = false;
  for (let from = page.text.indexOf(wanted); from >= 0; from = page.text.indexOf(wanted, from + 1)) {
    const start = page.at[from], end = page.at[from + wanted.length - 1] + 1, span = raw.slice(start, end), before = raw.slice(0, start), after = raw.slice(end);
    const whole = !(/^\d/.test(span) && /(?:[\p{L}\p{N}]|\d[.,])$/u.test(before)) && !(/^[.,]\d/.test(span) && /\d$/.test(before)) && !(/\d$/.test(span) && /^[.,]?\d/.test(after)) && !(/\d[.,]$/.test(span) && /^\d/.test(after));
    if (whole && numbersIn(span).join(' ') === numbers) return 'found';
    cut = true;
  }
  return cut ? 'cut' : '';
}
// A declared name is taken out of a text only where it stands as whole words.
const withoutName = (text, name) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${name.normalize('NFKC').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}]|\\.\\d)`, 'gu'), ' ');
const plain = (content) => content.map((part) => part.text ?? '\u0001').join('');

export async function pdfPages(file, { signal } = {}) {
  const { stdout } = await promisify(execFile)('/usr/bin/pdftotext', ['-enc', 'UTF-8', file, '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000, ...(signal ? { signal } : {}) });
  const pages = stdout.split('\f');
  if (pages.length > 1 && !pages.at(-1).trim()) pages.pop();
  return pages;
}

// + - * / and parentheses over named values.
export function evaluateFormula(formula, values) {
  const bad = () => { throw new Error(`The formula "${formula}" cannot be calculated.`); };
  const tokens = String(formula).match(/\d+(?:\.\d+)?|[a-z][a-z0-9_]*|[-+*/()]|\S/g) ?? bad();
  let at = 0;
  const atom = () => {
    const token = tokens[at++];
    if (token === '-') return -atom();
    if (token === '(') { const value = sum(); return tokens[at++] === ')' ? value : bad(); }
    if (/^\d/.test(token ?? '')) return Number(token);
    return token !== undefined && Object.hasOwn(values, token) ? values[token] : bad();
  };
  const product = () => { let value = atom(); while (tokens[at] === '*' || tokens[at] === '/') value = tokens[at++] === '*' ? value * atom() : value / atom(); return value; };
  const sum = () => { let value = product(); while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product(); return value; };
  const value = sum();
  return at === tokens.length && Number.isFinite(value) ? value : bad();
}

export async function checkIssue(issue, { loadPages, loadAbstract, loadCount, hasFigure }) {
  const problems = [], checked = { quotes: 0, numbers: 0 };
  const report = (path, code, message) => problems.push({ path, code, message });
  const once = (load) => { const cache = new Map(); return (key) => { if (!cache.has(key)) cache.set(key, load(key)); return cache.get(key); }; };
  const pagesOf = once(loadPages), abstractOf = once(loadAbstract);

  async function checkQuote(item, path) {
    checked.quotes++;
    const wanted = squash(item.quote);
    if (wanted.length < MIN_QUOTE) return report(path, 'QUOTE_TOO_SHORT', `Quote at least ${MIN_QUOTE} characters.`);
    if (item.basis === 'abstract') {
      const abstract = await abstractOf(item.ref);
      if (!abstract) return report(path, 'SOURCE_MISSING', `No abstract for ${item.ref}.`);
      const found = findQuote(abstract, item.quote);
      if (found === 'cut') return report(path, 'QUOTE_CUTS_NUMBER', 'The quote changes or cuts a number of the source.');
      return found ? undefined : report(path, 'QUOTE_NOT_FOUND', `Not in the abstract of ${item.ref}.`);
    }
    const source = await pagesOf(item.ref);
    if (!source) return report(path, 'SOURCE_MISSING', `No PDF for ${item.ref}.`);
    if (source.sha256 !== issue.refs[item.ref].pdfSha256) return report(path, 'SOURCE_CHANGED', `The PDF of ${item.ref} is not the version recorded in the issue.`);
    const found = findQuote(source.pages[item.page - 1] ?? '', item.quote);
    if (found === 'found') return undefined;
    if (found === 'cut') return report(path, 'QUOTE_CUTS_NUMBER', 'The quote changes or cuts a number of the source.');
    const other = source.pages.findIndex((text) => findQuote(text, item.quote));
    return other >= 0 ? report(path, 'QUOTE_WRONG_PAGE', `Found on page ${other + 1}, not page ${item.page}.`) : report(path, 'QUOTE_NOT_FOUND', `Not in ${item.ref}.`);
  }
  async function checkEvidence(list, path) {
    for (const [index, item] of list.entries()) {
      const at = `${path}.evidence[${index}]`;
      if (item.kind === 'quote') await checkQuote(item, at);
      else if (item.kind === 'count') {
        const value = await loadCount({ source: item.source, method: item.method }, issue.window);
        if (value !== item.value) report(at, 'COUNT_MISMATCH', `Counted ${value ?? 'nothing'}, the issue says ${item.value}.`);
      } else {
        const values = {};
        for (const [n, input] of item.inputs.entries()) {
          await checkQuote(input.evidence, `${at}.inputs[${n}].evidence`);
          if (!numbersIn(input.evidence.quote).includes(input.value.replaceAll(',', ''))) report(`${at}.inputs[${n}]`, 'NUMBER_WITHOUT_EVIDENCE', `${input.value} is not in its quote.`);
          values[input.name] = Number(input.value.replaceAll(',', ''));
        }
        const result = item.result.replaceAll(',', '');
        let value = NaN;
        try { if ((item.formula.match(/\d+(?:\.\d+)?/g) ?? []).every((literal) => ['1', '100', '1000'].includes(literal))) value = evaluateFormula(item.formula, values); } catch { /* reported as a mismatch */ }
        const tolerance = 0.5 * 10 ** -(result.split('.')[1]?.length ?? 0) + 1e-9;
        if (!/^-?\d+(\.\d+)?$/.test(result) || !(Math.abs(value - Number(result)) <= tolerance)) report(at, 'FORMULA_MISMATCH', `${item.formula} gives ${value}, the issue says ${item.result}.`);
      }
    }
  }
  const refsOf = (list) => list.flatMap((item) => (item.kind === 'quote' ? [item.ref] : item.kind === 'derived' ? item.inputs.map((input) => input.evidence.ref) : []));
  const supported = (list) => new Set(list.flatMap((item) => {
    if (item.kind === 'quote') return numbersIn(item.quote);
    if (item.kind === 'count') return [String(item.value)];
    return [item.result.replace(/^-/, '').replaceAll(',', ''), ...item.inputs.map((input) => input.value.replaceAll(',', ''))];
  }));
  function checkNumbers(text, evidence, path, { cited = [], dates = false } = {}) {
    const refs = [...new Set([...cited, ...refsOf(evidence)])].map((id) => issue.refs[id]);
    let rest = text.normalize('NFKC').replace(LABELS, ' ');
    for (const name of refs.flatMap((ref) => ref.names).sort((a, b) => b.length - a.length)) rest = withoutName(rest, name);
    if (dates) rest = rest.replace(DATES, ' ');
    const allowed = supported(evidence);
    for (const ref of refs) for (const date of Object.values(ref.dates)) if (date) allowed.add(date.slice(0, 4));
    const numbers = numbersIn(rest);
    checked.numbers += numbers.length;
    const missing = [...new Set(numbers.filter((item) => !allowed.has(item)))];
    if (missing.length) report(path, 'NUMBER_WITHOUT_EVIDENCE', `Not in the evidence here: ${missing.join(', ')}.`);
  }
  const allEvidence = (block) => [...block.evidence, ...(block.rows ?? []).flat().flatMap((cell) => cell.evidence), ...(block.bars ?? []).flatMap((bar) => bar.evidence)];
  const featureEvidence = (topicId) => issue.sections.filter((item) => item.kind === 'feature' && (!topicId || item.topicId === topicId)).flatMap((item) => item.blocks.flatMap(allEvidence));

  const { cover } = issue;
  checkNumbers(cover.title, featureEvidence(cover.topicId), 'cover.title');
  checkNumbers(cover.claim, featureEvidence(cover.topicId), 'cover.claim');
  cover.lines.forEach((line, index) => checkNumbers(line, featureEvidence(''), `cover.lines[${index}]`));
  for (const [s, section] of issue.sections.entries()) {
    const at = `sections[${s}]`, dates = ['editorial', 'overview', 'references'].includes(section.kind);
    const around = [...section.blocks.flatMap(allEvidence), ...(section.topicId ? featureEvidence(section.topicId) : [])];
    checkNumbers(section.title, around, `${at}.title`, { dates });
    checkNumbers(section.standfirst, around, `${at}.standfirst`, { dates });
    for (const [b, block] of section.blocks.entries()) {
      const path = `${at}.blocks[${b}]`;
      await checkEvidence(block.evidence, path);
      const parts = block.content ? [block.content] : block.items ?? [];
      const cited = parts.flat().flatMap((part) => (part.ref ? [part.ref] : []));
      if (parts.length) checkNumbers(parts.map(plain).join('\n'), block.evidence, path, { cited, dates });
      if (block.caption) checkNumbers([block.caption, ...(block.columns ?? [])].join('\n'), allEvidence(block), path, { dates });
      for (const [r, row] of (block.rows ?? []).entries()) for (const [c, cell] of row.entries()) {
        const place = `${path}.rows[${r}][${c}]`;
        await checkEvidence(cell.evidence, place);
        // The row's own references name its method (for example "Harbor 2.5"), so their names are known in every cell.
        const rowRefs = row.flatMap((item) => [...refsOf(item.evidence), ...item.content.flatMap((part) => (part.ref ? [part.ref] : []))]);
        checkNumbers(plain(cell.content), cell.evidence, place, { cited: rowRefs });
      }
      for (const [n, bar] of (block.bars ?? []).entries()) {
        await checkEvidence(bar.evidence, `${path}.bars[${n}]`);
        checkNumbers(`${bar.label} ${bar.value}`, bar.evidence, `${path}.bars[${n}]`);
      }
    }
  }
  for (const [id, figure] of Object.entries(issue.figures)) {
    if (figure.withdrawn) continue;
    if (!(await hasFigure(figure.sha256))) report(`figures.${id}`, 'FIGURE_MISSING', 'The image file is missing.');
    const numbers = numbersIn(figure.caption.replace(LABELS, ' '));
    const page = numbers.length ? new Set(numbersIn((await pagesOf(figure.ref))?.pages[figure.page - 1] ?? '')) : new Set();
    const missing = numbers.filter((item) => !page.has(item));
    if (missing.length) report(`figures.${id}.caption`, 'NUMBER_WITHOUT_EVIDENCE', `Not on page ${figure.page}: ${missing.join(', ')}.`);
  }
  for (const [id, ref] of Object.entries(issue.refs)) for (const [index, name] of ref.names.entries()) {
    const known = [ref.title, (await abstractOf(id)) ?? ''].some((text) => withoutName(text.normalize('NFKC'), name) !== text.normalize('NFKC'));
    if (!known) report(`refs.${id}.names[${index}]`, 'NAME_NOT_IN_SOURCE', `"${name}" is in neither the title nor the abstract.`);
  }
  return { ok: !problems.length, problems, checked };
}
