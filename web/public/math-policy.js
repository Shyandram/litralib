export const MAX_LATEX_LENGTH = 2000;
export function validateLatex(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_LATEX_LENGTH || /[\x00-\x08\x0e-\x1f]/.test(value)) throw new Error('Use a math expression of at most 2000 characters.');
  const latex = value.trim();
  if (/\\(?:def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|require|autoload|input|include|includegraphics|write|read|openout|openin|catcode|csname|href|url|html\w*|class|style|cssId|unicode)(?![a-zA-Z])/i.test(latex)) throw new Error('Only mathematical LaTeX is supported; file, link, HTML and custom-macro commands are disabled.');
  let depth = 0;
  for (const char of latex.replace(/\\[{}]/g, '')) { if (char === '{' && ++depth > 40) throw new Error('The math expression is too deeply nested.'); if (char === '}') depth--; }
  if ((latex.match(/&/g) || []).length > 48 || (latex.match(/\\\\/g) || []).length > 24) throw new Error('The math expression is too large.');
  return latex;
}

// Delimited math only: prose/HTML is never interpreted as markup.
export function mathSegments(text) {
  const result = [], source = String(text || '');
  const pattern = /\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|(?<![\\$])\$([^$\n]+?)(?<!\\)\$(?!\$)/g;
  let offset = 0;
  for (const match of source.matchAll(pattern)) {
    const latex = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (match[4] && /^\s*\d[\d.,]*(?:\s|$)/.test(latex)) continue; // Currency is not math.
    if (match.index > offset) result.push({ text: source.slice(offset, match.index) });
    result.push({ latex, display: match[1] !== undefined || match[3] !== undefined, original: match[0] }); offset = match.index + match[0].length;
  }
  if (offset < source.length) result.push({ text: source.slice(offset) });
  return result;
}

// A readable plain-text form of delimited math, for places that show text only (library cards): the
// delimiters go, common macros become Unicode, and font wrappers such as \mathrm{x} keep their argument.
const PLAIN_MACROS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', approx: '≈', sim: '∼', infty: '∞',
  to: '→', rightarrow: '→', leftarrow: '←', in: '∈', sum: 'Σ', prod: 'Π', partial: '∂', nabla: '∇', ell: 'ℓ', ldots: '…', cdots: '⋯',
};
export function plainMath(text) {
  return mathSegments(text).map((segment) => {
    if (segment.latex === undefined) return segment.text;
    return segment.latex
      .replace(/\\(?:mathrm|mathbf|mathit|mathcal|mathbb|text|textbf|operatorname|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\([A-Za-z]+)/g, (whole, name) => PLAIN_MACROS[name] ?? (/^(?:left|right|big|Big|quad|qquad)$/.test(name) ? '' : whole))
      .replace(/\\[,;! ]/g, ' ').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  }).join('');
}
