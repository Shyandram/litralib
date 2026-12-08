// Writer on phones (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md): the pure helpers behind the key
// bar, the keyboard-aware window, the PDF tap bar, pinch zoom, "this section" for the Agent and the Comments sheet.
import test from 'node:test'
import assert from 'node:assert/strict'
import { PHONE_KEYS, nextSlot, landsInWrite, KEYBOARD_MIN, TAP_SLOP, TAP_MS, keyChange, phoneViewport, windowFit, layoutKeyboard, tapIntent, pointerGesture, pinchStep, sectionAround, sheetThreads, canResolve, showInText, sheetRequest, sheetDismiss, sheetKey, trapFocus } from '../module/frontend/shell/phone.mjs'

test('the key bar keys type like the keyboard; { and $ pair or wrap, } steps over a closing brace', () => {
  assert.deepEqual(PHONE_KEYS, ['\\', '{', '}', '$', '_', '^', '&', '%', '~'])
  assert.deepEqual(keyChange('{', { from: 5, to: 5, doc: 'hello world' }), { changes: { from: 5, to: 5, insert: '{}' }, selection: { anchor: 6, head: 6 } })
  assert.deepEqual(keyChange('{', { from: 0, to: 5, doc: 'hello world' }), { changes: { from: 0, to: 5, insert: '{hello}' }, selection: { anchor: 1, head: 6 } })
  assert.deepEqual(keyChange('$', { from: 3, to: 3, doc: 'a = b' }), { changes: { from: 3, to: 3, insert: '$$' }, selection: { anchor: 4, head: 4 } })
  assert.deepEqual(keyChange('$', { from: 0, to: 1, doc: 'a = b' }), { changes: { from: 0, to: 1, insert: '$a$' }, selection: { anchor: 1, head: 2 } })
  assert.deepEqual(keyChange('}', { from: 1, to: 1, doc: '{}' }), { changes: null, selection: { anchor: 2, head: 2 } })
  assert.deepEqual(keyChange('}', { from: 1, to: 1, doc: '{a' }), { changes: { from: 1, to: 1, insert: '}' }, selection: { anchor: 2, head: 2 } })
  assert.deepEqual(keyChange('\\', { from: 2, to: 2, doc: 'ab' }), { changes: { from: 2, to: 2, insert: '\\' }, selection: { anchor: 3, head: 3 } })
  assert.deepEqual(keyChange('~', { from: 1, to: 3, doc: 'abcd' }), { changes: { from: 1, to: 3, insert: '~' }, selection: { anchor: 2, head: 2 } })
  assert.equal(keyChange('#', { from: 0, to: 0, doc: '' }), null)
})

test('the keyboard is the layout height hidden below the visual viewport; the URL bar does not count', () => {
  assert.equal(KEYBOARD_MIN, 120)
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 844, offsetTop: 0 }), { keyboard: 0, top: 0, open: false })
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 508, offsetTop: 0 }), { keyboard: 336, top: 0, open: true })
  const scrolled = phoneViewport({ layoutHeight: 844, height: 508, offsetTop: 120 })
  assert.deepEqual(scrolled, { keyboard: 216, top: 120, open: true })
  assert.equal(scrolled.top + (844 - scrolled.keyboard - scrolled.top), 120 + 508, 'the window ends at the visible bottom')
  for (const height of [800, 760, 900]) assert.equal(phoneViewport({ layoutHeight: 844, height, offsetTop: 0 }).keyboard, 0, String(height))
  assert.deepEqual(phoneViewport({ layoutHeight: NaN, height: 500, offsetTop: 0 }), { keyboard: 0, top: 0, open: false })
  assert.deepEqual(phoneViewport({}), { keyboard: 0, top: 0, open: false })
})

test('a pinch-zoomed page is not a keyboard: the visual viewport shrinks with the zoom, not with a keyboard', () => {
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 422, offsetTop: 200, scale: 2 }), { keyboard: 0, top: 0, open: false })
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 562, offsetTop: 100, scale: 1.5 }), { keyboard: 0, top: 0, open: false })
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 508, offsetTop: 120, scale: 1.005 }), { keyboard: 216, top: 120, open: true }, 'rounding noise still counts')
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 508, offsetTop: 120, scale: 1 }), { keyboard: 216, top: 120, open: true })
  assert.deepEqual(phoneViewport({ layoutHeight: 844, height: 508, offsetTop: 120, scale: undefined }), { keyboard: 216, top: 120, open: true }, 'no scale is scale 1')
})

test('Android: the keyboard shrinks the layout; a rotation with the keyboard up keeps it up until it goes', () => {
  const run = steps => steps.reduce((state, step) => [...state, layoutKeyboard(state.at(-1) ?? null, step)], []).map(state => state.up)
  // Portrait, a field focused and the keyboard up, rotated to landscape: still up; the keyboard goes (Android's back
  // button keeps the focus): down; it comes back: up.
  assert.deepEqual(run([
    { width: 390, height: 844, textFocused: false },
    { width: 390, height: 508, textFocused: true },
    { width: 844, height: 150, textFocused: true },
    { width: 844, height: 390, textFocused: true },
    { width: 844, height: 150, textFocused: true },
  ]), [false, true, true, false, true])
  // A focused field without a keyboard (Overleaf focuses the editor on load) rotates without one.
  assert.deepEqual(run([
    { width: 390, height: 844, textFocused: true },
    { width: 844, height: 390, textFocused: true },
    { width: 844, height: 390, textFocused: true },
  ]), [false, false, false])
  // Rotated with the keyboard up, then the field loses focus: no keyboard, and the baseline is the full height again.
  const states = [
    { width: 390, height: 844, textFocused: false }, { width: 390, height: 508, textFocused: true },
    { width: 844, height: 150, textFocused: true }, { width: 844, height: 150, textFocused: false }, { width: 844, height: 390, textFocused: false },
    { width: 844, height: 150, textFocused: true },
  ].reduce((state, step) => [...state, layoutKeyboard(state.at(-1) ?? null, step)], [])
  assert.deepEqual(states.map(state => state.up), [false, true, true, false, false, true])
  assert.equal(states.at(-1).tallest, 390)
})

test('a short still touch on PDF text opens the tap bar; swipes, long presses, selections, links, pins and mice do not', () => {
  assert.equal(TAP_SLOP, 10); assert.equal(TAP_MS, 500)
  const tap = (extra = {}) => tapIntent({ pointerType: 'touch', start: { x: 100, y: 200, t: 1000 }, end: { x: 103, y: 200, t: 1120 }, pointers: 1, collapsed: true, target: 'text', ...extra })
  assert.equal(tap(), 'line')
  assert.equal(tap({ pointerType: 'pen' }), 'line')
  assert.equal(tap({ pointerType: 'mouse' }), 'ignore')
  assert.equal(tap({ end: { x: 114, y: 200, t: 1120 } }), 'ignore', 'a 14px move is a swipe')
  assert.equal(tap({ end: { x: 103, y: 200, t: 1650 } }), 'ignore', 'a 650ms press is a long press')
  assert.equal(tap({ collapsed: false }), 'ignore')
  assert.equal(tap({ target: 'link' }), 'ignore')
  assert.equal(tap({ target: 'pin' }), 'ignore')
  assert.equal(tap({ pointers: 2 }), 'ignore')
  assert.equal(tap({ target: 'other' }), 'close')
})

test('a gesture that ever had two fingers is not a tap, even at the last finger up', () => {
  const gesture = pointerGesture()
  // A quick two-finger tap: both fingers down, then up one after the other.
  gesture.down(1, { x: 10, y: 10, t: 0 }); gesture.down(2, { x: 60, y: 10, t: 5 })
  assert.deepEqual(gesture.up(2), { start: { x: 60, y: 10, t: 5 }, pointers: 2 })
  assert.deepEqual(gesture.up(1), { start: { x: 10, y: 10, t: 0 }, pointers: 2 }, 'the last finger still counts the second')
  // The next gesture starts afresh.
  gesture.down(3, { x: 1, y: 1, t: 100 })
  assert.deepEqual(gesture.up(3), { start: { x: 1, y: 1, t: 100 }, pointers: 1 })
  // A finger the browser took over (pointercancel) still counted for the gesture.
  gesture.down(4, { t: 200 }); gesture.down(5, { t: 201 }); gesture.cancel(4)
  assert.equal(gesture.up(5).pointers, 2)
  gesture.down(6, { t: 300 })
  assert.equal(gesture.up(6).pointers, 1)
  assert.equal(gesture.up(99), null, 'an up without a down')
  assert.equal(tapIntent({ pointerType: 'touch', start: { x: 0, y: 0, t: 0 }, end: { x: 0, y: 0, t: 50 }, pointers: 2, target: 'text' }), 'ignore')
})

test('a pinch becomes Ctrl+wheel steps the PDF viewer already understands', () => {
  assert.deepEqual(pinchStep(100, 110), { deltaY: -2 })
  assert.deepEqual(pinchStep(110, 100), { deltaY: 2 })
  assert.equal(pinchStep(100, 102), null)
  assert.deepEqual(pinchStep(100, 150), { deltaY: -4 })
  assert.deepEqual(pinchStep(100, 50), { deltaY: 4 })
  assert.equal(pinchStep(0, 10), null)
  assert.equal(pinchStep(100, NaN), null)
  // The inverse of use-mouse-wheel-zoom: 1 + |deltaY| / 20 is the pinch factor (at most 1.2 a step).
  assert.equal(1 + Math.abs(pinchStep(100, 110).deltaY) / 20, 1.1)
})

const DOC = '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nAlpha.\n% \\section{Old}\n\\subsection{Detail}\nBeta.\n\\section*{Method}\nGamma.\n\\end{document}\n'

test('this section: the nearest heading before the cursor, to the next one of the same or a higher level', () => {
  const method = DOC.indexOf('\\section*{Method}')
  assert.deepEqual(sectionAround(DOC, DOC.indexOf('Alpha')), { from: DOC.indexOf('\\section{Intro}'), to: method, title: 'Intro', line: 3, endLine: 7, cut: false })
  assert.equal(sectionAround(DOC, DOC.indexOf('Old')).title, 'Intro', 'a commented heading does not count')
  assert.deepEqual(sectionAround(DOC, DOC.indexOf('Beta')), { from: DOC.indexOf('\\subsection{Detail}'), to: method, title: 'Detail', line: 6, endLine: 7, cut: false })
  assert.deepEqual(sectionAround(DOC, DOC.indexOf('Gamma')), { from: method, to: DOC.indexOf('\\end{document}'), title: 'Method', line: 8, endLine: 9, cut: false })
  assert.equal(sectionAround(DOC, 0), null)
  assert.equal(sectionAround('\\section{The \\emph{best} way}\nText.', 20).title, 'The \\emph{best} way')
  assert.equal(sectionAround('\\section[Short]{  Long title  }\nText.', 30).title, 'Long title')
  assert.equal(sectionAround('\\section{' + 'x'.repeat(100) + '}\n', 5).title, 'x'.repeat(79) + '…')
  const long = sectionAround('\\section{Big}\n' + 'y'.repeat(30000), 20)
  assert.equal(long.to - long.from, 20000); assert.equal(long.cut, true)
})

test('the Comments sheet lists open threads with a range, current file first, quotes squashed', () => {
  const ranges = [
    { id: 'D2', ranges: { comments: [{ op: { t: 'd', p: 10, c: 'two' } }] } },
    { id: 'D1', ranges: { comments: [{ op: { t: 'a', p: 50, c: '  one\n  text ' } }, { op: { t: 'e', p: 5, c: 'x' } }, { op: { t: 'b', p: 1, c: 'y' } }] } },
  ]
  const message = (id, user, content) => ({ id, user, content })
  const threads = {
    a: { messages: [message('m1', { first_name: 'Ada', last_name: 'Lovelace' }, 'Hello')] },
    b: { resolved: true, messages: [message('m2', {}, 'Done')] },
    c: { messages: [] },
    d: { messages: [message('m3', { email: 'd@example.com' }, 'Two')] },
    e: { messages: [message('m4', null, 'Five')] },
  }
  const pathOf = id => ({ D1: 'main.tex', D2: 'intro.tex' })[id]
  const list = sheetThreads(threads, ranges, { currentDocId: 'D1', pathOf })
  assert.deepEqual(list.map(item => item.threadId), ['e', 'a', 'd'])
  const [e, a, d] = list
  assert.equal(a.quote, 'one text')
  assert.deepEqual(a.messages, [{ id: 'm1', author: 'Ada Lovelace', content: 'Hello' }])
  assert.equal(d.messages[0].author, 'd@example.com'); assert.equal(e.messages[0].author, 'Someone')
  assert.equal(d.path, pathOf('D2')); assert.equal(d.current, false); assert.equal(a.current, true)
  assert.deepEqual([a.docId, a.offset, a.path], ['D1', 50, 'main.tex'])
  assert.equal(sheetThreads(threads, [{ id: 'D1', ranges: { comments: [{ op: { t: 'a', p: 0, c: 'z'.repeat(200) } }] } }], { currentDocId: null, pathOf })[0].quote, 'z'.repeat(159) + '…')
  assert.deepEqual(sheetThreads(null, null, {}), [])
})

test('Resolve in the sheet: anyone who may resolve all comments, or the thread\'s author who may resolve their own', () => {
  const ranges = [{ id: 'D1', ranges: { comments: [{ op: { t: 'a', p: 1, c: 'x' } }, { op: { t: 'b', p: 2, c: 'y' } }, { op: { t: 'c', p: 3, c: 'z' } }] } }]
  const threads = {
    a: { messages: [{ id: 'm1', user: { id: 'me', first_name: 'Me' }, content: 'Mine' }, { id: 'm2', user: { id: 'you' }, content: 'Reply' }] },
    b: { messages: [{ id: 'm3', user: { id: 'you' }, content: 'Yours' }, { id: 'm4', user: { id: 'me' }, content: 'My reply' }] },
    c: { messages: [{ id: 'm5', user_id: 'me', content: 'Mine, no user object' }] },
  }
  const [a, b, c] = sheetThreads(threads, ranges, { currentDocId: 'D1' })
  assert.deepEqual([a.authorId, b.authorId, c.authorId], ['me', 'you', 'me'], 'the thread author is its first message\'s')
  const all = { comment: true, resolveOwnComments: true, resolveAllComments: true }, own = { comment: true, resolveOwnComments: true, resolveAllComments: false }
  const none = { comment: true, resolveOwnComments: false, resolveAllComments: false }
  assert.deepEqual([a, b, c].map(item => canResolve(all, item, 'me')), [true, true, true])
  assert.deepEqual([a, b, c].map(item => canResolve(own, item, 'me')), [true, false, true], 'a reply does not make the thread mine')
  assert.deepEqual([a, b, c].map(item => canResolve(none, item, 'me')), [false, false, false], 'commenting alone is not resolving')
  assert.equal(canResolve(own, { authorId: null }, null), false, 'no author and no user never match')
  assert.equal(canResolve(null, a, 'me'), false)
})

test('Show in text from any pane: the sheet closes, the Write pane shows, then the editor goes to the comment', () => {
  const calls = []
  showInText({ docId: 'D1', offset: 42 }, {
    close: () => calls.push(['close']),
    showPane: pane => { calls.push(['show', pane]); return true },
    bridge: { reveal: (place, options) => calls.push(['reveal', place, options]) },
  })
  assert.deepEqual(calls, [['close'], ['show', 'editor'], ['reveal', { docId: 'D1', offset: 42 }, { panel: false }]])
  // Without a bridge nothing breaks.
  assert.doesNotThrow(() => showInText({ docId: 'D1', offset: 0 }, { close() {}, showPane: () => false, bridge: null }))
})

test('the Comments sheet opens once: a request while it is open keeps it (and what is typed in it)', () => {
  const first = sheetRequest(null, { compose: false, threads: ['a'] }, 1)
  assert.deepEqual(first, { compose: false, threads: ['a'], key: 1 })
  assert.deepEqual(sheetRequest(null, { threads: 'nope' }, 7), { compose: false, threads: [], key: 7 })
  assert.equal(sheetRequest(first, { compose: false, threads: ['a'] }, 2), first, 'the same request changes nothing')
  const more = sheetRequest(first, { compose: true, threads: ['b', 'a'] }, 3)
  assert.equal(more.key, 1, 'not remounted')
  assert.deepEqual(more, { compose: true, threads: ['a', 'b'], key: 1 }, 'the new comment box and the threads asked for are added')
  assert.equal(sheetRequest(more, { compose: false }, 4), more, 'an open new comment box stays')
})

test('closing the Comments sheet by its backdrop or Escape asks first when a reply or a new comment has text', () => {
  assert.equal(sheetDismiss([]), 'close')
  assert.equal(sheetDismiss(['', '  \n ']), 'close')
  assert.equal(sheetDismiss(['', 'Half a reply']), 'ask')
  assert.equal(sheetDismiss(undefined), 'close')
})

test('keys in the Comments sheet: Escape closes the sheet, or only the @Agent choices from inside them; Tab stays inside', () => {
  assert.equal(sheetKey({ key: 'Escape' }), 'dismiss')
  assert.equal(sheetKey({ key: 'Escape', inChoices: true }), 'choices', 'Escape in the @Agent choices leaves the sheet open')
  assert.equal(sheetKey({ key: 'Tab' }), 'trap'); assert.equal(sheetKey({ key: 'Tab', shiftKey: true }), 'trap')
  assert.equal(sheetKey({ key: 'Enter' }), null)
  // The element to focus for Tab (null: the browser's own next one is inside the sheet), of `count` in order.
  assert.equal(trapFocus(5, 4, false), 0, 'Tab from the last goes to the first')
  assert.equal(trapFocus(5, 0, true), 4, 'Shift+Tab from the first goes to the last')
  assert.equal(trapFocus(5, 2, false), null); assert.equal(trapFocus(5, 2, true), null)
  assert.equal(trapFocus(5, -1, false), 0, 'from the sheet itself or outside it: the first')
  assert.equal(trapFocus(5, -1, true), 4)
  assert.equal(trapFocus(0, -1, false), -1, 'nothing to focus: stay on the sheet')
})

test('the phone window is fitted to what is visible, measured from its own box (not from the reported layout height)', () => {
  assert.deepEqual(windowFit({ boxTop: 0, boxBottom: 844, height: 844, offsetTop: 0 }), { top: 0, cut: 0 })
  assert.deepEqual(windowFit({ boxTop: 0, boxBottom: 844, height: 388, offsetTop: 120 }), { top: 120, cut: 336 }, 'keyboard up, scrolled')
  assert.deepEqual(windowFit({ boxTop: 0, boxBottom: 844, height: 734, offsetTop: 0 }), { top: 0, cut: 110 }, 'a box taller than the screen (browser bars) is cut as well')
  assert.deepEqual(windowFit({ boxTop: -60, boxBottom: 784, height: 388, offsetTop: 0 }), { top: 60, cut: 396 }, 'the page itself was scrolled')
  assert.deepEqual(windowFit({ boxTop: 0, boxBottom: 500, height: 844, offsetTop: 0 }), { top: 0, cut: 0 })
  assert.deepEqual(windowFit({ boxTop: 0, boxBottom: 844, height: 422, offsetTop: 200, scale: 2 }), { top: 0, cut: 0 }, 'pinch zoom')
  assert.deepEqual(windowFit({ boxTop: NaN, boxBottom: 844, height: 400, offsetTop: 0 }), { top: 0, cut: 0 })
  assert.deepEqual(windowFit({}), { top: 0, cut: 0 })
})

test('phone keys: _ and ^ bring braces, & and % insert themselves', () => {
  for (const key of ['_', '^', '&', '%']) assert.ok(PHONE_KEYS.includes(key))
  assert.deepEqual(keyChange('_', { from: 1, to: 1, doc: 'x' }), { changes: { from: 1, to: 1, insert: '_{}' }, selection: { anchor: 3, head: 3 } })
  assert.deepEqual(keyChange('^', { from: 1, to: 3, doc: 'x23' }), { changes: { from: 1, to: 3, insert: '^{23}' }, selection: { anchor: 3, head: 5 } })
  assert.deepEqual(keyChange('&', { from: 0, to: 0, doc: '' }), { changes: { from: 0, to: 0, insert: '&' }, selection: { anchor: 1, head: 1 } })
  assert.deepEqual(keyChange('%', { from: 0, to: 0, doc: '' }), { changes: { from: 0, to: 0, insert: '%' }, selection: { anchor: 1, head: 1 } })
})

test('phone keys: Next slot jumps past the next unescaped closer on the line', () => {
  const doc = '\\frac{a}{b} \\{ x\\} $y$\nnext}'
  assert.equal(nextSlot(doc, 6), 8)               // inside {a} -> after }
  assert.equal(nextSlot(doc, 8), 11)              // at {b} -> after its }
  assert.equal(nextSlot(doc, 11), 20)             // \} is escaped; the next is the $ opening $y$
  assert.equal(nextSlot(doc, 20), 22)             // its closing $
  assert.equal(nextSlot(doc, 22), 22)             // at the line end: nothing (never the next line)
  assert.equal(nextSlot('abc', 1), 3)             // none: the line end
  assert.equal(nextSlot('a)b]c', 0), 2)
})

test('phone jumps: an Outline section, a file and a search result land in Write; folders, menus and renames do not', () => {
  // A node is described by the selectors it sits inside (what Element.closest would find).
  const node = (...inside) => ({ closest: selector => (selector.split(',').some(one => inside.includes(one.trim())) ? {} : null) })
  assert.equal(landsInWrite(node('.outline-item-link')), true)
  assert.equal(landsInWrite(node('.matched-file-hit')), true)
  assert.equal(landsInWrite(node('li[role="treeitem"]:not([aria-expanded]) .entity')), true)
  assert.equal(landsInWrite(node('li[role="treeitem"]:not([aria-expanded]) .entity', 'button')), false, 'the file menu')
  assert.equal(landsInWrite(node('li[role="treeitem"]:not([aria-expanded]) .entity', 'input')), false, 'a rename')
  assert.equal(landsInWrite(node('.outline-item-expand-collapse-btn')), false, 'a section fold')
  assert.equal(landsInWrite(node()), false)
  assert.equal(landsInWrite(null), false)
})
