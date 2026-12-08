import test from 'node:test'
import assert from 'node:assert/strict'
import { productionCommand } from '../compiler/production-command.mjs'
test('production compile disables user rc and shell escape and rejects executable overrides', () => {
  const command = productionCommand(['latexmk','-cd','-pdf','-f','$COMPILE_DIR/main.tex'])
  assert.ok(command.includes('-norc'))
  assert.ok(command.includes('-no-shell-escape'))
  for (const bad of [['latexmk','-shell-escape','main.tex'],['latexmk','-r','latexmkrc','main.tex'],['latexmk','-pdflatex=sh','main.tex'], ['sh','-c','anything']]) assert.throws(() => productionCommand(bad))
  assert.deepEqual(productionCommand(['texcount','-inc','main.tex']), ['texcount','-inc','main.tex'])
})
