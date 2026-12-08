// The library's small zip reader and writer for Writer templates: round-trips names and bytes, refuses archives it
// cannot read safely, names project paths the way Overleaf's zip import does, and guesses the main document with
// Overleaf's own root-document order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip, projectPaths, guessMain } from '../src/zip.mjs';

const zipNamed = (name) => writeZip([{ name, data: Buffer.from('x') }]);
function zipWithFlag(bit) {
  const zip = Buffer.from(writeZip([{ name: 'a.tex', data: Buffer.from('x') }]));
  const at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  zip.writeUInt16LE(zip.readUInt16LE(at + 8) | bit, at + 8);
  return zip;
}

test('writeZip and readZip round-trip names and bytes', () => {
  const zip = writeZip([{ name: 'paper/main.tex', data: Buffer.from('\\documentclass{article}') }, { name: 'paper/sty/cvpr.sty', data: Buffer.alloc(70_000, 7) }]);
  const entries = readZip(zip);
  assert.deepEqual(entries.map((e) => [e.name, e.size]), [['paper/main.tex', 23], ['paper/sty/cvpr.sty', 70_000]]);
  assert.equal(entries[1].data().equals(Buffer.alloc(70_000, 7)), true);
  assert.equal(entries[0].data().toString(), '\\documentclass{article}');
});

test('readZip refuses what it cannot read safely', () => {
  for (const bad of [Buffer.from('not a zip'), writeZip([{ name: 'a.tex', data: Buffer.from('x') }]).subarray(0, 40), zipWithFlag(1), zipNamed('../evil.tex'), zipNamed('/abs.tex'), zipNamed('a\\b.tex')])
    assert.throws(() => readZip(bad), { code: 'ZIP_UNREADABLE' });
});

test('readZip leaves out directory entries', () => {
  assert.deepEqual(readZip(writeZip([{ name: 'kit/', data: Buffer.alloc(0) }, { name: 'kit/main.tex', data: Buffer.from('m') }])).map((e) => e.name), ['kit/main.tex']);
});

test('projectPaths strips one shared top-level folder like Overleaf, ignoring __MACOSX', () => {
  assert.deepEqual(projectPaths(['kit/main.tex', 'kit/sty/a.sty', '__MACOSX/kit/._main.tex', 'kit/.DS_Store']), { strip: 'kit/', paths: ['main.tex', 'sty/a.sty'] });
  assert.deepEqual(projectPaths(['main.tex', 'sec/a.tex']), { strip: '', paths: ['main.tex', 'sec/a.tex'] });
  assert.deepEqual(projectPaths(['kit/main.tex', 'other/a.tex']), { strip: '', paths: ['kit/main.tex', 'other/a.tex'] });
});

test('guessMain follows Overleaf root-document order', () => {
  const f = (path, text, size = text.length) => ({ path, text, size });
  assert.equal(guessMain([f('sec/main.tex', '\\documentclass{x}'), f('paper.tex', '\\documentclass{x}', 900), f('notes.tex', 'no class')]), 'paper.tex');
  assert.equal(guessMain([f('b.tex', '\\documentclass{x}', 10), f('main.tex', '\\documentclass{x}', 99)]), 'main.tex');
  assert.equal(guessMain([f('a.tex', 'plain')]), '');
  assert.equal(guessMain([f('a.TEX', '\r\n\\documentclass{x}'), f('b.sty', '\\documentclass{x}')]), 'a.TEX');
});

test('guessMain reads candidates one at a time and stops at the first main document', () => {
  let read = 0;
  const f = (path, text) => ({ path, size: 10, text: () => { read++; return text; } });
  assert.equal(guessMain([f('a.tex', 'plain'), f('b.tex', '\\documentclass{x}'), f('c.tex', '\\documentclass{x}'), f('d.tex', '\\documentclass{x}')]), 'b.tex');
  assert.equal(read, 2);
});
