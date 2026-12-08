// Phone styles that reach outside the Lattice window (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md).
// shell.scss also loads with the stock shell (LITRALIB_WRITING_SHELL=stock: workspace-controls.jsx imports the shell
// module and marks the phone pane on html in either shell), so a rule keyed on that mark alone changes stock Overleaf
// too. Hiding Overleaf's floating Add comment is for the Lattice shell only: stock phones keep it.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const scss = await fs.readFile(fileURLToPath(new URL('../module/frontend/shell/shell.scss', import.meta.url)), 'utf8')
// Top-level rules: the selector before each { at the start of a line, with the block after it.
const rules = [...scss.matchAll(/^([^\s/@}][^{\n]*(?:,\n[^{\n]*)*)\{([^}]*)\}/gm)].map(match => ({ selector: match[1].trim(), body: match[2] }))

test('the phone pane mark hides Overleaf\'s Add comment tooltip only in the Lattice shell', () => {
  const hiding = rules.filter(rule => rule.selector.includes('.review-tooltip-menu-container') && /display:\s*none/.test(rule.body))
  assert.ok(hiding.length > 0, 'the Lattice shell still hides the floating Add comment on phones')
  for (const rule of hiding) {
    for (const selector of rule.selector.split(',').map(part => part.trim())) {
      assert.match(selector, /\[data-litralib-shell="lattice"\]/, 'gated on the Lattice window: ' + selector)
    }
  }
})
