import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_SPOTS, canGoBack, goBack, lastSpotPane, registerEditorSpots, registerPdfScroller, rememberSpot } from '../module/frontend/jump-back.mjs'
import { registerPhonePane } from '../module/frontend/phone-pane.mjs'

test('Back restores the editor spot and the PDF scroll from before the last jump; repeated spots are kept once', async () => {
  const restored = [], scroller = { scrollTop: 0, scrollLeft: 0, scrollTo({ top, left }) { this.scrollTop = top; this.scrollLeft = left } }
  let editor = { docId: 'd1', anchor: 5, head: 9, top: 120 }
  const offEditor = registerEditorSpots({ read: () => ({ ...editor }), restore: async spot => { restored.push(spot) } })
  const offPdf = registerPdfScroller(() => scroller)
  assert.equal(canGoBack(), false)
  scroller.scrollTop = 300; rememberSpot(); rememberSpot()
  editor = { docId: 'd2', anchor: 1, head: 1, top: 0 }; scroller.scrollTop = 900; rememberSpot()
  scroller.scrollTop = 1500
  await goBack()
  assert.equal(scroller.scrollTop, 900); assert.deepEqual(restored.at(-1), { docId: 'd2', anchor: 1, head: 1, top: 0 })
  await goBack()
  assert.equal(scroller.scrollTop, 300); assert.deepEqual(restored.at(-1), { docId: 'd1', anchor: 5, head: 9, top: 120 })
  assert.equal(canGoBack(), false, 'the identical second spot was not stored twice')
  for (let i = 0; i < MAX_SPOTS + 5; i++) { scroller.scrollTop = i; rememberSpot() }
  let count = 0; while (canGoBack()) { await goBack(); count++ }
  assert.equal(count, MAX_SPOTS); assert.equal(scroller.scrollTop, 5, 'the oldest spots drop first')
  offEditor(); offPdf()
  rememberSpot(); assert.equal(canGoBack(), false, 'nothing to remember without an editor or a PDF')
  assert.equal(lastSpotPane(), null)
})

// On a phone one pane shows at a time: Back first shows the pane the jump started from, then restores only that side,
// and never focuses the editor (that would raise the keyboard).
function phone(pane) {
  const calls = [], scroller = { scrollTop: 0, scrollLeft: 0, scrollTo({ top, left }) { calls.push(['scrollTo', top]); this.scrollTop = top; this.scrollLeft = left } }
  const editor = { docId: 'd1', anchor: 3, head: 3, top: 40 }
  const offs = [
    registerEditorSpots({ read: () => ({ ...editor }), restore: async (spot, options) => { calls.push(['restore', spot, options]) } }),
    registerPdfScroller(() => scroller),
    registerPhonePane({ current: () => pane, show: next => { calls.push(['show', next]) } }),
  ]
  return { calls, scroller, off: () => { for (const off of offs) off() } }
}

test('phone: Back to the PDF shows the PDF pane first, then restores only its scroll', async () => {
  const { calls, scroller, off } = phone('pdf')
  scroller.scrollTop = 700; rememberSpot()
  assert.equal(lastSpotPane(), 'pdf')
  scroller.scrollTop = 50
  await goBack()
  assert.deepEqual(calls, [['show', 'pdf'], ['scrollTo', 700]])
  assert.equal(canGoBack(), false); assert.equal(lastSpotPane(), null)
  off()
})

test('phone: Back to the editor shows the editor pane, restores the editor without focus, and leaves the PDF alone', async () => {
  const { calls, scroller, off } = phone('editor')
  scroller.scrollTop = 300; rememberSpot()
  assert.equal(lastSpotPane(), 'editor')
  scroller.scrollTop = 900
  await goBack()
  assert.deepEqual(calls, [['show', 'editor'], ['restore', { docId: 'd1', anchor: 3, head: 3, top: 40 }, { focus: false }]])
  assert.equal(scroller.scrollTop, 900)
  off()
})

// A spot remembered on a phone, with the phone pane gone by Back (the window widened to a computer): the pane cannot be
// shown, so Back restores both sides as on a computer.
test('a phone spot with no phone pane registered by Back restores the PDF scroll and the editor', async () => {
  const calls = [], scroller = { scrollTop: 0, scrollLeft: 0, scrollTo({ top, left }) { calls.push(['scrollTo', top]); this.scrollTop = top; this.scrollLeft = left } }
  const editor = { docId: 'd1', anchor: 3, head: 3, top: 40 }
  const offEditor = registerEditorSpots({ read: () => ({ ...editor }), restore: async (spot, options) => { calls.push(['restore', spot, options]) } })
  const offPdf = registerPdfScroller(() => scroller)
  const offPane = registerPhonePane({ current: () => 'editor', show: next => { calls.push(['show', next]) } })
  scroller.scrollTop = 600; rememberSpot()
  assert.equal(lastSpotPane(), 'editor')
  offPane()
  scroller.scrollTop = 20
  await goBack()
  assert.deepEqual(calls, [['scrollTo', 600], ['restore', { docId: 'd1', anchor: 3, head: 3, top: 40 }, undefined]])
  offEditor(); offPdf()
})
