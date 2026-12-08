// SPDX-License-Identifier: AGPL-3.0-only
// The Agent's changes marked in the editor (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md), for the
// person who asked only (the places come from their own turns, agent/turns.mjs review). Each undecided place shows the
// removed lines above it, struck through on a red ground (a widget: not part of the file, never selected or copied),
// the added lines on a green ground, and Keep / Revert. A bar above the editor counts the places of this file and has
// Keep all, Revert all, Previous and Next (Shift+F7 and F7). Keep only records the decision; Revert is an ordinary
// edit at the place's current position (it merges with collaborators and Ctrl+Z takes it back), then recorded.
// - A place is found again by its added lines and context (agent-review.mjs locatePlace) once this editor has the
//   Agent's write (its ShareJS version reached the write's); not found then, it is treated as kept. Writer sends the
//   line each place is at in the document now; at the version Writer read, only that line counts, and otherwise a
//   place that matches in more than one spot is not marked (a Revert is never made at an ambiguous place).
// - A change from someone else touching a place drops its marks here and decides nothing, so a Revert never
//   overwrites their text; the place is marked again if the next load finds it.
// - An older turn's place that a newer turn's place overlaps is treated as kept.
// - More than 200 undecided places in this file: no marks; the bar counts them and offers Keep all / Revert all.
// - Inert in the stock shell (no Agent there). All text is set as text.
import { StateEffect, StateField, Transaction, type EditorState, type Extension, type Range } from '@codemirror/state'
import { EditorView, Decoration, WidgetType, ViewPlugin, showPanel, keymap, type DecorationSet, type Panel, type ViewUpdate } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import getMeta from '@/utils/meta'
import { revertChange, foldRemoved, followMarks, sortPlaces, placeKey, REVIEW_LIMITS, REVIEW_KEYS, stepPlace, ALL_REVIEWED } from './agent-review.mjs'
import { reviewChanged, watchReview, takeReviewFocus, createDecisionQueue, registerReviewFlush, watchRelease, passingFailure } from './agent-review-bus.mjs'
import { expectAgentUpdates } from './audit-expected-update.mjs'
import { flushEdits } from './agent-focus.mjs'

type Place = { turn: string; file: number; place: number; at: string; version: number | null; line: number | null; lineVersion?: number; lineLength?: number; removed: string[]; added: string[]; above: string[]; below: string[] }
type Over = { turn: string; file: number; count: number; at: string }
type Mark = { key: string; turn: string; file: number; place: number; at: number; from: number; to: number; tail: boolean; removed: string[]; added: string[]; label: string; spans: { removed: (number[][] | null)[]; added: (number[][] | null)[] } }
type Review = { marks: Mark[]; over: Over[]; message: string; expanded: Set<string>; released: Set<string> }

const keyOf = (place: { turn: string; file: number; place: number }): string => placeKey(place)
const setMarks = StateEffect.define<{ marks: Mark[]; over: Over[] }>()
const dropMarks = StateEffect.define<string[]>()
const setMessage = StateEffect.define<string>()
const expand = StateEffect.define<string>()

const reviewField = StateField.define<Review>({
  create: () => ({ marks: [], over: [], message: '', expanded: new Set(), released: new Set() }),
  update(value, tr) {
    let { marks, over, message, expanded, released } = value
    if (tr.docChanged && marks.length) {
      // Someone else's change in a place: its marks go here, undecided (a Revert must not overwrite their text).
      const followed = followMarks(marks, { remote: tr.annotation(Transaction.remote) === true, touches: (from: number, to: number) => tr.changes.touchesRange(from, to) !== false, mapPos: (pos: number, assoc: number) => tr.changes.mapPos(pos, assoc) })
      marks = followed.marks
      if (followed.released.length) released = new Set([...released, ...followed.released])
    }
    for (const effect of tr.effects) {
      if (effect.is(setMarks)) { marks = effect.value.marks; over = effect.value.over }
      else if (effect.is(dropMarks)) marks = marks.filter(mark => !effect.value.includes(mark.key))
      else if (effect.is(setMessage)) message = effect.value
      else if (effect.is(expand)) expanded = new Set([...expanded, effect.value])
    }
    return marks === value.marks && over === value.over && message === value.message && expanded === value.expanded && released === value.released ? value : { marks, over, message, expanded, released }
  },
  provide: field => showPanel.from(field, value => (value.marks.length || value.over.length || value.message ? createBar : null)),
})

// The Agent's undecided places in this file, as [from, to] ranges (a section holding one is not moved).
export function reviewRanges(state: EditorState): [number, number][] {
  return (state.field(reviewField, false)?.marks ?? []).map(mark => [mark.from, mark.to] as [number, number])
}

// Whether [from, to] touches one of the Agent's review places (the selection bar stays off them).
export function reviewCovers(state: EditorState, from: number, to: number): boolean {
  const review = state.field(reviewField, false)
  return Boolean(review?.marks.some(mark => mark.from <= to && mark.to >= from))
}

// The view (this file's editor) that holds a mark's controls: set by the plugin.
type Controls = { keep(key: string): void; revert(key: string): void; keepAll(): void; revertAll(): void; step(direction: 1 | -1): void }
const controls = new WeakMap<EditorView, Controls>()

function element(tag: string, className: string, text = '') {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}
function button(text: string, className: string, onClick: () => void, title = '') {
  const node = element('button', 'lt-review-button ' + className, text) as HTMLButtonElement
  node.type = 'button'
  if (title) node.title = title
  // The editor keeps its selection; the click still lands.
  node.addEventListener('mousedown', event => event.preventDefault())
  node.addEventListener('click', event => { event.preventDefault(); onClick() })
  return node
}
// A line with some parts marked: plain text and spans, all as text.
function spanned(line: string, spans: number[][] | null, whole: string, part: string) {
  const node = element('div', 'lt-review-del-line')
  if (!spans) { node.append(element('span', whole, line)); return node }
  let at = 0
  for (const [from, to] of spans) {
    if (from > at) node.append(document.createTextNode(line.slice(at, from)))
    node.append(element('span', part, line.slice(from, to)))
    at = to
  }
  if (at < line.length) node.append(document.createTextNode(line.slice(at)))
  return node
}

class PlaceWidget extends WidgetType {
  constructor(readonly mark: Mark, readonly number: number, readonly total: number, readonly open: boolean) { super() }
  eq(other: PlaceWidget) { return other.mark.key === this.mark.key && other.mark.removed === this.mark.removed && other.number === this.number && other.total === this.total && other.open === this.open }
  toDOM(view: EditorView) {
    const { mark } = this
    const dom = element('div', 'lt-review-place')
    dom.dataset.reviewKey = mark.key
    dom.setAttribute('role', 'group'); dom.setAttribute('aria-label', mark.label)
    const head = element('div', 'lt-review-head')
    head.append(element('span', 'lt-review-title', `Agent change ${this.number} of ${this.total}`))
    head.append(button('Keep', 'lt-review-keep', () => controls.get(view)?.keep(mark.key), 'Keep the Agent\'s text here'))
    head.append(button('Revert', 'lt-review-revert', () => controls.get(view)?.revert(mark.key), 'Put back what was here before'))
    dom.append(head)
    if (mark.removed.length) {
      const removed = element('div', 'lt-review-removed')
      const folded = this.open ? { lines: mark.removed, folded: 0 } : foldRemoved(mark.removed)
      if (folded.folded) removed.append(button(`Show ${folded.folded} removed lines`, 'lt-review-unfold', () => view.dispatch({ effects: expand.of(mark.key) })))
      folded.lines.forEach((line: string, index: number) => removed.append(spanned(line, mark.spans.removed[index] ?? null, 'lt-review-del-whole', 'lt-review-del-word')))
      dom.append(removed)
    }
    dom.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); view.focus() } })
    return dom
  }
  ignoreEvent() { return true }
}

// Each place: its widget above the place's first line (for old lines removed from the file's end, below the line that
// was before them), and its added lines on green; in a line the Agent only partly changed, the changed words
// stronger. Once the author has edited the added text, its lines are green whole.
const decorationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (!tr.docChanged && tr.state.field(reviewField) === tr.startState.field(reviewField)) return value
    return placeDecorations(tr.state)
  },
  provide: field => EditorView.decorations.from(field),
})
function placeDecorations(state: EditorState): DecorationSet {
  const { marks, expanded } = state.field(reviewField)
  if (!marks.length) return Decoration.none
  const ranges: Range<Decoration>[] = []
  const sorted = [...marks].sort((a, b) => a.from - b.from)
  sorted.forEach((mark, index) => {
    if (mark.to > state.doc.length) return
    const widget = new PlaceWidget(mark, index + 1, sorted.length, expanded.has(mark.key))
    // Old lines from the end of the file are shown below the line that was before them (where Revert puts them).
    ranges.push(Decoration.widget({ widget, block: true, side: mark.tail ? 1 : -1 }).range(mark.tail ? state.doc.lineAt(mark.from).to : state.doc.lineAt(mark.from).from))
    if (!mark.added.length) return
    const exact = state.doc.sliceString(mark.from, mark.to) === mark.added.join('\n')
    const first = state.doc.lineAt(mark.from).number, last = state.doc.lineAt(mark.to).number
    for (let number = first; number <= last; number++) {
      const line = state.doc.line(number), spans = exact ? mark.spans.added[number - first] : null
      ranges.push(Decoration.line({ class: spans ? 'lt-review-add-soft' : 'lt-review-add' }).range(line.from))
      if (spans) for (const [from, to] of spans) if (to > from) ranges.push(Decoration.mark({ class: 'lt-review-add-word' }).range(line.from + from, line.from + to))
    }
  })
  return Decoration.set(ranges, true)
}

// The bar above the editor: the count (read out when it changes), Keep all, Revert all, Previous, Next.
function createBar(view: EditorView): Panel {
  const dom = element('div', 'lt-review-bar')
  dom.setAttribute('role', 'region'); dom.setAttribute('aria-label', 'Agent changes in this file')
  const count = element('span', 'lt-review-count'); count.setAttribute('role', 'status'); count.setAttribute('aria-live', 'polite')
  const message = element('span', 'lt-review-message'); message.setAttribute('role', 'alert')
  const act = (name: keyof Controls, ...args: any[]) => () => (controls.get(view) as any)?.[name](...args)
  const keepAll = button('Keep all', 'lt-review-keep-all', act('keepAll'), 'Keep every undecided change of these Agent requests')
  const revertAll = button('Revert all', 'lt-review-revert-all', act('revertAll'), 'Put back what was there before every undecided change of these Agent requests')
  const previous = button('Previous', 'lt-review-previous', act('step', -1), `Previous change (${REVIEW_KEYS.previous.label})`)
  const next = button('Next', 'lt-review-next', act('step', 1), `Next change (${REVIEW_KEYS.next.label})`)
  previous.setAttribute('aria-keyshortcuts', REVIEW_KEYS.previous.label); next.setAttribute('aria-keyshortcuts', REVIEW_KEYS.next.label)
  const actions = element('span', 'lt-review-actions')
  actions.append(keepAll, revertAll, previous, next)
  dom.append(count, actions, message)
  const render = (state: EditorState) => {
    const { marks, over, message: text } = state.field(reviewField)
    const total = marks.length + over.reduce((sum, item) => sum + item.count, 0)
    count.textContent = !total ? '' : over.length ? `The Agent changed ${total} places in this file, too many to mark here` : `Agent changed ${total} ${total === 1 ? 'place' : 'places'} in this file`
    previous.hidden = next.hidden = !marks.length
    keepAll.hidden = revertAll.hidden = !total
    message.textContent = text
  }
  render(view.state)
  return { dom, top: true, update: update => render(update.state) }
}

async function request(projectId: string, path: string, body?: unknown) {
  const response = await fetch(`/project/${projectId}/litralib/agent${path}`, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: AbortSignal.timeout(60000),
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'Writer could not reach the Agent.'), { status: response.status })
  return result
}

const PHONE = '(max-width: 760px)'
let views = 0
export function agentReview(options: Record<string, any>): Extension {
  if (getMeta('ol-litralibShell') === 'stock') return []
  const projectId = getMeta('ol-project_id') as string, userId = getMeta('ol-user_id') as string
  const container = options.currentDoc?.currentDoc, docId = container?.doc_id as string | undefined
  if (!projectId || !docId) return []
  // The server version this editor has (null when it cannot be read).
  const version = (): number | null => { try { const value = container?.doc?.getVersion?.(); return Number.isSafeInteger(value) ? value : null } catch { return null } }

  const plugin = ViewPlugin.define(view => {
    const owner = 'review-' + ++views
    let places: Place[] = [], over: Over[] = [], pending = new Set<string>(), retry: ReturnType<typeof setTimeout> | null = null, first = true, alive = true
    const decided = new Set<string>()
    // After a choice could not be saved, loading the places decides nothing by itself (no loop of failing requests)
    // until the author chooses Keep or Revert again.
    let unsaved = false
    const queue = createDecisionQueue({
      send: async (turn: string, file: number, decisions: [number, string][]) => { await request(projectId, '/decide', { turnId: turn, file, decisions }); reviewChanged(projectId, owner) },
      // Refused as 409 (the request is being reverted, briefly while the panel reverts one of its files, or for good):
      // reload the places and send again the decisions whose places are still undecided.
      again: async (error: any, turn: string, file: number, decisions: [number, string][]) => {
        // Too many requests, a server error or offline: the same decisions again after a pause.
        if (passingFailure(error)) return decisions
        if (error?.status !== 409) return null
        if (!alive) return decisions
        await load()
        return decisions.filter(([place]) => places.some(item => item.turn === turn && item.file === file && item.place === place))
      },
      // Not saved after the last try: those places are undecided again (shown again where they can still be found).
      onError: (error: any, turn: string, file: number, decisions: [number, string][]) => {
        // The request has expired meanwhile: nothing is left to decide.
        if (error?.status === 404) return
        for (const [place] of decisions) decided.delete(keyOf({ turn, file, place }))
        unsaved = true
        if (alive) { view.dispatch({ effects: setMessage.of('Could not save your choice. Try again.') }); void load() }
      },
    })
    const decide = (mark: { turn: string; file: number; place: number; key?: string }, word: 'kept' | 'reverted', chosen = false) => {
      if (chosen) unsaved = false
      else if (unsaved) return
      const key = mark.key ?? keyOf(mark)
      if (decided.has(key)) return
      decided.add(key); queue.add(mark.turn, mark.file, mark.place, word)
    }
    const field = () => view.state.field(reviewField)
    const dispatch = (spec: Parameters<EditorView['dispatch']>[0]) => { if (alive) view.dispatch(spec) }

    async function load() {
      try {
        const result = await request(projectId, '/review?doc=' + encodeURIComponent(docId!))
        if (!alive) return
        places = Array.isArray(result.places) ? result.places : []
        over = Array.isArray(result.over) ? result.over : []
        locate()
      } catch { /* not the asker, no access, or offline: no marks */ }
    }
    // Find the undecided places in the text now; keep the ones already followed where they are.
    function locate() {
      retry = null
      if (!alive) return
      const followed = new Map(field().marks.map(mark => [mark.key, mark]))
      // Not here yet (this editor has not received the Agent's write): pending; gone, or rewritten by a newer turn: kept.
      const sorted = sortPlaces(places, { text: view.state.doc.toString(), version: version(), first, decided, followed, released: field().released })
      first = false
      pending = sorted.pending
      for (const place of sorted.keep) decide(place, 'kept')
      let shown: Mark[] = sorted.marks
      let counted = over
      const total = shown.length + over.reduce((sum, item) => sum + item.count, 0)
      if (total > REVIEW_LIMITS.places) {
        // Too many to mark: the bar counts them per request and file.
        const groups = new Map<string, Over>()
        for (const mark of shown) { const id = mark.turn + ':' + mark.file; const group = groups.get(id) ?? { turn: mark.turn, file: mark.file, count: 0, at: '' }; group.count++; groups.set(id, group) }
        counted = [...over, ...groups.values()]
        shown = []
      }
      dispatch({ effects: setMarks.of({ marks: shown, over: counted }) })
      if (shown.length && takeReviewFocus(projectId, docId!)) step(1, -1, false)
    }
    // Move to the next or previous place from the cursor (wrapping), and put the keyboard on its Keep.
    function step(direction: 1 | -1, from = view.state.selection.main.head, focusKeep = true) {
      const target = stepPlace(field().marks, direction, from)
      if (!target) return false
      dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'center' }) })
      if (focusKeep) requestAnimationFrame(() => (view.dom.querySelector(`[data-review-key="${CSS.escape(target.key)}"] .lt-review-keep`) as HTMLElement | null)?.focus())
      return true
    }
    const turnsHere = () => {
      const { marks, over: counted } = field()
      const at = new Map<string, number>()
      for (const mark of marks) at.set(mark.turn, mark.at)
      for (const item of counted) at.set(item.turn, Date.parse(item.at) || 0)
      return [...at].sort((a, b) => b[1] - a[1]).map(([turn]) => turn)
    }
    async function whole(path: '/decide' | '/undo') {
      const turns = turnsHere()
      if (!turns.length) return
      // The marks go first, so the Undo's own writes arriving here are not taken for someone else's change.
      const handled = field().marks.map(mark => mark.key)
      for (const key of handled) decided.add(key)
      dispatch({ effects: [setMarks.of({ marks: [], over: [] }), setMessage.of('')] })
      try {
        await queue.flush()
        if (path === '/undo') { await flushEdits(projectId); expectAgentUpdates(projectId, userId, 30000) }
        let note = ''
        for (const turn of turns) {
          const result = await request(projectId, path, path === '/undo' ? { turnId: turn } : { turnId: turn, all: 'kept' })
          // The author's edit met a place of this file: Undo left it as it is, with its places (marked again below).
          const left = path === '/undo' && Array.isArray(result?.turn?.files) ? result.turn.files.find((file: any) => file.docId === docId && file.state === 'applied' && file.reason) : null
          if (left && !note) note = String(left.reason)
        }
        dispatch({ effects: [setMarks.of({ marks: [], over: [] }), setMessage.of(note)] })
      } catch (error) {
        dispatch({ effects: setMessage.of(error instanceof Error ? error.message : 'Writer could not reach the Agent.') })
      }
      // Writer now says which places are still undecided (none of a reverted or kept file).
      for (const key of handled) decided.delete(key)
      reviewChanged(projectId, owner)
      void load()
    }
    // After a Keep or Revert: the last place says so; on a phone the next place comes on screen and the keyboard stays
    // down (docs/superpowers/specs/2026-11-17-phone-review-flow-design.md); on a computer the editor keeps focus.
    let saidAll: ReturnType<typeof setTimeout> | null = null
    function afterDecision(at: number) {
      const { marks, over: counted } = field()
      if (!marks.length && !counted.length) {
        dispatch({ effects: setMessage.of(ALL_REVIEWED) })
        if (saidAll) clearTimeout(saidAll)
        saidAll = setTimeout(() => { saidAll = null; if (alive && field().message === ALL_REVIEWED) view.dispatch({ effects: setMessage.of('') }) }, 4000)
      }
      if (!window.matchMedia?.(PHONE).matches) { view.focus(); return }
      const next = stepPlace(marks, 1, at)
      if (next) dispatch({ effects: EditorView.scrollIntoView(next.from, { y: 'center' }) })
    }
    controls.set(view, {
      keep(key) {
        const mark = field().marks.find(item => item.key === key)
        if (!mark) return
        decide(mark, 'kept', true)
        dispatch({ effects: [dropMarks.of([key]), setMessage.of('')] })
        afterDecision(view.state.doc.lineAt(Math.min(mark.from, view.state.doc.length)).to)
      },
      revert(key) {
        const mark = field().marks.find(item => item.key === key)
        if (!mark) return
        const change = revertChange(view.state.doc.toString(), { from: mark.from, to: mark.to, tail: mark.tail, removed: mark.removed, hasAdded: mark.added.length > 0 })
        decide(mark, 'reverted', true)
        dispatch({ changes: change, effects: [dropMarks.of([key]), setMessage.of('')], annotations: isolateHistory.of('full') })
        afterDecision(change.from + (change.insert?.length ?? 0))
      },
      keepAll: () => { void whole('/decide') },
      revertAll: () => { void whole('/undo') },
      step: direction => { step(direction) },
    })
    const stopWatching = watchReview(projectId, () => { void load() }, owner)
    const stopFlush = registerReviewFlush(projectId, () => queue.flush())
    // The panel's Undo of a turn: its marks go now (the server then has no places for it).
    const stopRelease = watchRelease(projectId, (turn: string) => {
      const keys = field().marks.filter(mark => mark.turn === turn).map(mark => mark.key)
      if (keys.length) dispatch({ effects: dropMarks.of(keys) })
    })
    // The text this editor opens with is what the server has, so a place not found in it is gone.
    setTimeout(() => { void load() }, 0)
    return {
      update(update: ViewUpdate) {
        // Waiting for the Agent's write to reach this editor: look again once the text settles.
        if (update.docChanged && pending.size && !retry) retry = setTimeout(locate, 300)
      },
      destroy() {
        alive = false
        if (retry) clearTimeout(retry)
        if (saidAll) clearTimeout(saidAll)
        stopWatching(); stopFlush(); stopRelease(); controls.delete(view)
        void queue.flush()
      },
    }
  })

  return [
    reviewField, decorationField, plugin,
    keymap.of([
      { key: REVIEW_KEYS.next.key, run: view => { const own = controls.get(view); if (!own || !view.state.field(reviewField).marks.length) return false; own.step(1); return true } },
      { key: REVIEW_KEYS.previous.key, run: view => { const own = controls.get(view); if (!own || !view.state.field(reviewField).marks.length) return false; own.step(-1); return true } },
    ]),
  ]
}
