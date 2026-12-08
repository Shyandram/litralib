// Math-only JS parser. No TeX engine, shell, files from input, autoload or HTML extensions.
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/util/asyncLoad/esm.js';
let input = '';
for await (const chunk of process.stdin) { input += chunk; if (input.length > 5000) throw new Error('Input limit.'); }
const { latex, display } = JSON.parse(input);
const adaptor = liteAdaptor({ fontSize: 32 }); RegisterHTMLHandler(adaptor);
const tex = new TeX({ packages: ['base', 'ams', 'boldsymbol'], maxBuffer: 4000, maxTemplateSubstitutions: 1000, formatError: (_jax, error) => { throw error; } });
// MathJax 4 splits inline math into one <svg> per breakable piece; one image needs it unbroken.
const output = new SVG({ fontCache: 'none', linebreaks: { inline: false } });
const document = mathjax.document('', { InputJax: tex, OutputJax: output });
// Habits from paper sources that MathJax would reject: \bm (the bm package) is \boldsymbol, and an alignment
// & outside an environment is dropped before a relation (z&=…) and otherwise printed as an ampersand.
const RELATION = /^\s*(?:[=<>]|\\(?:le|ge|leq|geq|neq|approx|sim|equiv|propto)(?![A-Za-z]))/;
let source = latex.replace(/\\bm(?![A-Za-z])/g, '\\boldsymbol');
if (!/\\begin\s*\{/.test(source)) source = source.replace(/(?<!\\)&/g, (amp, at, text) => RELATION.test(text.slice(at + 1)) ? '' : '\\&');
const node = await document.convertPromise(source, { display: Boolean(display), em: 32, ex: 16, containerWidth: 1400 });
const svg = adaptor.tags(node, 'svg')[0];
if (!svg) throw new Error('No equation output.');
const box = adaptor.getAttribute(svg, 'viewBox').split(/\s+/).map(Number);
if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0 || box[2] > 100_000 || box[3] > 20_000) throw new Error('Equation dimensions exceed limits.');
adaptor.setAttribute(svg, 'width', String(Math.max(8, Math.min(1600, box[2] * .08))));
adaptor.setAttribute(svg, 'height', String(Math.max(8, Math.min(640, box[3] * .08))));
adaptor.setAttribute(svg, 'color', '#111111'); adaptor.removeAttribute(svg, 'style');
const cleanMetadata = node => {
  if (adaptor.kind(node).startsWith('#')) return;
  adaptor.removeAttribute(node, 'data-latex'); adaptor.removeAttribute(node, 'data-mjx-texclass');
  for (const child of adaptor.childNodes(node)) cleanMetadata(child);
};
cleanMetadata(svg);
process.stdout.write(adaptor.outerHTML(svg).replaceAll('currentColor', '#111111'));
