// The SyncTeX arrows on the divider between the code and the PDF point at the side they jump to, whatever the layout.
import test from 'node:test'
import assert from 'node:assert/strict'
import { syncArrows } from '../module/frontend/shell/sync-divider.mjs'

test('the arrows point at the PDF and at the code in every layout', () => {
  assert.deepEqual(syncArrows({}), { toPdf: 'right', toCode: 'left' })
  assert.deepEqual(syncArrows({ pdfFirst: true }), { toPdf: 'left', toCode: 'right' })
  assert.deepEqual(syncArrows({ rows: true }), { toPdf: 'down', toCode: 'up' })
  assert.deepEqual(syncArrows({ rows: true, pdfFirst: true }), { toPdf: 'up', toCode: 'down' })
})
