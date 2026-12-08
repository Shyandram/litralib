// A non-ASCII character in a compiled rule makes Sass/cssnano put a byte-order mark into the bundled stylesheet; in
// the IDE bundle it lands before .lt-window, which drops the window layout (every pane collapses). Escapes do not help:
// the minifier turns them back into the character. Keep the shell's styles ASCII outside comments.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../module/frontend')
async function * scss(folder) {
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name)
    if (entry.isDirectory()) yield * scss(file)
    else if (entry.name.endsWith('.scss')) yield file
  }
}

test('Writer stylesheets have no non-ASCII characters (or escapes of them) outside comments', async () => {
  const found = []
  for await (const file of scss(dir)) {
    const text = (await fs.readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '')
    text.split('\n').forEach((line, index) => {
      const code = line.replace(/(^|[^:])\/\/.*$/, '$1')
      const escaped = [...code.matchAll(/\\([0-9a-f]{1,6})/gi)].some(match => parseInt(match[1], 16) > 0x7f)
      if (/[^\x00-\x7F]/.test(code) || escaped) found.push(`${path.relative(dir, file)}:${index + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(found, [])
})
