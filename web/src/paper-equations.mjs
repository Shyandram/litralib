import { validateLatex } from '../public/math-policy.js';
const clean = (text, max = 1000) => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const quoted = text => clean(text, 200_000).normalize('NFKC');
export function normalizePaperEquations(value, { sourceText } = {}) {
  const equations = [];
  for (const input of Array.isArray(value) ? value.slice(0, 3) : []) {
    try {
      if (!input || typeof input !== 'object') continue;
      const latex = validateLatex(input.latex), sourceQuote = clean(input.sourceQuote, 1600);
      const symbols = (Array.isArray(input.symbols) ? input.symbols : []).slice(0, 8).flatMap(item => {
        const symbol = clean(item?.symbol, 100), meaning = clean(item?.meaning, 300);
        try { validateLatex(symbol); return meaning ? [{ symbol, meaning }] : []; } catch { return []; }
      });
      const explanation = clean(input.explanation, 1200), steps = (Array.isArray(input.steps) ? input.steps : []).slice(0, 5).map(step => clean(step, 700)).filter(Boolean);
      if (sourceQuote.length < 8 || !symbols.length || !explanation || !steps.length || (sourceText !== undefined && !quoted(sourceText).includes(quoted(sourceQuote)))) continue;
      if (equations.some(item => item.latex === latex)) continue;
      equations.push({ title: clean(input.title, 120) || 'Key equation', latex, symbols, explanation, steps, reference: clean(input.reference, 160) || 'Equation in supplied source', sourceQuote });
    } catch { /* Unsupported, ungrounded or unsafe formulas are not promoted into insights. */ }
  }
  return equations;
}
