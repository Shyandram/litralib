import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const sourceRoot = fileURLToPath(new URL('../module/frontend/lattice/', import.meta.url));
test('Lattice heading formatting produces readable native outline labels while preserving unknown TeX', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-lattice-heading-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ['latex-visible-source', 'latex-heading-title']) {
    const source = await fs.readFile(path.join(sourceRoot, name + '.ts'), 'utf8');
    const code = stripTypeScriptTypes(source).replace('"./latex-visible-source"', '"./latex-visible-source.mjs"');
    await fs.writeFile(path.join(dir, name + '.mjs'), code);
  }
  const { headingTitle } = await import(pathToFileURL(path.join(dir, 'latex-heading-title.mjs')));
  assert.equal(headingTitle(String.raw`A \textbf{nested \emph{title}} \label{sec:hidden} \thanks{private note} and $x_i$`), 'A nested title and $x_i$');
  assert.equal(headingTitle(String.raw`Garc\'{i}a \& \LaTeX{} methods`), 'García & LaTeX methods');
  assert.equal(headingTitle(String.raw`Keep \custom{unknown} and \(x+y\)`), String.raw`Keep \custom{unknown} and \(x+y\)`);
  assert.equal(headingTitle('  Line one\n   line two  '), 'Line one line two');
  assert.equal(headingTitle(String.raw`\label{only-label}`), '');
  const { visibleLatexSource } = await import(pathToFileURL(path.join(dir, 'latex-visible-source.mjs')));
  const input = String.raw`% \section{Hidden}
\begin{verbatim}\section{Not a heading}\end{verbatim}
\section{Real}`;
  const visible = visibleLatexSource(input);
  assert.equal(visible.length, input.length);
  assert.deepEqual([...visible.matchAll(/\n/g)].map(m => m.index), [...input.matchAll(/\n/g)].map(m => m.index));
  assert.doesNotMatch(visible, /Hidden|Not a heading/);
  assert.match(visible, /Real/);
});

test('copied Lattice modules and notices match the recorded upstream bytes', async () => {
  const { createHash } = await import('node:crypto');
  const manifest = JSON.parse(await fs.readFile(path.join(sourceRoot, 'upstream.json'), 'utf8'));
  assert.equal(manifest.commit, 'c8c19080c177c28439e1dc810c6e5201ad2fb431');
  assert.equal(manifest.license, 'Apache-2.0');
  assert.deepEqual(Object.keys(manifest.files).sort(), ['LICENSE', 'NOTICE', 'latex-heading-title.ts', 'latex-visible-source.ts']);
  for (const [name, entry] of Object.entries(manifest.files)) {
    assert.equal(entry.modified, false);
    assert.equal(createHash('sha256').update(await fs.readFile(path.join(sourceRoot, name))).digest('hex'), entry.sha256, name);
  }
});

test('native outline adapter bounds work and preserves unsupported TeX syntax', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-lattice-guard-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ['latex-visible-source', 'latex-heading-title']) {
    const code = stripTypeScriptTypes(await fs.readFile(path.join(sourceRoot, name + '.ts'), 'utf8')).replace('"./latex-visible-source"', '"./latex-visible-source.mjs"');
    await fs.writeFile(path.join(dir, name + '.mjs'), code);
  }
  const adapter = await fs.readFile(path.join(sourceRoot, '../outline-title.ts'), 'utf8');
  await fs.writeFile(path.join(dir, 'adapter.mjs'), stripTypeScriptTypes(adapter).replace("'./lattice/latex-heading-title'", "'./latex-heading-title.mjs'"));
  const { formatOutlineTitle } = await import(pathToFileURL(path.join(dir, 'adapter.mjs')));
  const unsupported = [
    'Title \\footnote\n{private note}',
    'Title \\v\n{c}',
    'Title \\texorpdfstring{TeX}\n{PDF}',
    'Title \\textbf\t{bold}',
    String.raw`See \ref*{sec:one}`,
    String.raw`Keep \custom*{unknown \textbf{format}}`,
    String.raw`\custom{first} {second \textbf{format}}`,
    String.raw`Keep \constructor{abc}`,
    String.raw`Keep \toString{abc}`,
    String.raw`Keep \custom {unknown \textbf{format}}`,
    String.raw`Math \[\textbf{x_i}\]`,
    String.raw`Unclosed $\textbf{x`,
    String.raw`Unclosed \(\textbf{x}`,
    '\\textbf{'.repeat(10000) + 'x' + '}'.repeat(10000),
    '\\textbf{'.repeat(80) + 'x' + '}'.repeat(80),
  ];
  for (const input of unsupported) assert.equal(formatOutlineTitle(input), input);
  assert.equal(formatOutlineTitle(String.raw`A \textbf{readable} title and $x_i$`), 'A readable title and $x_i$');
  assert.equal(formatOutlineTitle(String.raw`A \textbf{readable} title and \(x_i\)`), String.raw`A readable title and \(x_i\)`);
  assert.equal(formatOutlineTitle(String.raw`A \textbf{readable} title and \$5`), 'A readable title and $5');
});
