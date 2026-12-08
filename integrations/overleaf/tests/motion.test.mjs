// Writer's motion (module/frontend/shell/motion.mjs): where each kind of surface comes from and goes back to.
import test from 'node:test'
import assert from 'node:assert/strict'
import { offset } from '../module/frontend/shell/motion.mjs'

test('the panels column leaves to the side of the window it sits on', () => {
  assert.deepEqual(offset('side', { left: 0, width: 300 }, 1440), { translate: '-100% 0' })
  assert.deepEqual(offset('side', { left: 1140, width: 300 }, 1440), { translate: '100% 0' })
})

test('sheets rise from the bottom, menus drop under their button, cards grow, notices lift', () => {
  // Separate translate and scale, so an element's own transform (Popper's placement) is kept.
  assert.deepEqual(offset('bottom'), { translate: '0 100%' })
  assert.deepEqual(offset('drop'), { translate: '0 -6px' })
  assert.deepEqual(offset('grow'), { scale: '0.97' })
  assert.deepEqual(offset('lift'), { translate: '0 8px' })
  assert.deepEqual(offset('fade'), {})
})
