// SPDX-License-Identifier: AGPL-3.0-only
// Line-based three-way merge for agent turns: the agent edited `base`; the author may have kept typing (`current`).
// Changes on different lines combine; a region both changed differently is a conflict and the file is left alone.
// Also used for Undo (base = what the agent wrote, ours = what was there before it, theirs = the file now).

// Common subsequence of two line arrays as matched index pairs (Myers, after trimming the shared prefix and
// suffix). Returns null when the edit distance is too large to compute within the budget.
export function matchLines(a, b, budget = 40_000_000) {
  const ids = new Map(), id = line => { let value = ids.get(line); if (value === undefined) ids.set(line, value = ids.size); return value }
  const x = Int32Array.from(a, id), y = Int32Array.from(b, id)
  let start = 0, endA = x.length, endB = y.length
  while (start < endA && start < endB && x[start] === y[start]) start++
  while (endA > start && endB > start && x[endA - 1] === y[endB - 1]) { endA--; endB-- }
  const pairs = []
  for (let i = 0; i < start; i++) pairs.push([i, i])
  const n = endA - start, m = endB - start, max = n + m, offset = max + 1
  if (n && m) {
    const trace = []
    let v = new Int32Array(2 * max + 3), found = false, cost = 0
    for (let d = 0; d <= max && !found; d++) {
      cost += 2 * d + 1
      if (cost > budget) return null
      trace.push(v.slice(offset - d - 1, offset + d + 2))
      for (let k = -d; k <= d; k += 2) {
        let i = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
        let j = i - k
        while (i < n && j < m && x[start + i] === y[start + j]) { i++; j++ }
        v[offset + k] = i
        if (i >= n && j >= m) { found = true; break }
      }
    }
    // Walk back through the saved rows, collecting diagonal (matching) moves.
    const middle = []
    let i = n, j = m
    for (let d = trace.length - 1; d >= 0 && (i > 0 || j > 0); d--) {
      const row = trace[d], at = k => row[k + d + 1], k = i - j
      const previousK = d === 0 ? 0 : (k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1)
      const previousI = d === 0 ? 0 : at(previousK), previousJ = previousI - previousK
      while (i > previousI && j > previousJ) { i--; j--; middle.push([start + i, start + j]) }
      if (d > 0) { i = previousI; j = previousJ }
    }
    pairs.push(...middle.reverse())
  }
  for (let i = 0; i < x.length - endA; i++) pairs.push([endA + i, endB + i])
  return pairs
}

const same = (left, right) => left.length === right.length && left.every((line, index) => line === right[index])

// Merge `ours` (the agent's text) and `theirs` (the file now), both descended from `base`.
// Returns { text } or { conflict: true } (also when the texts are too different to merge safely).
export function mergeText(base, ours, theirs) {
  if (ours === theirs || base === ours) return { text: theirs }
  if (base === theirs) return { text: ours }
  const o = base.split('\n'), a = ours.split('\n'), b = theirs.split('\n')
  const toA = matchLines(o, a), toB = matchLines(o, b)
  if (!toA || !toB) return { conflict: true }
  const inA = new Map(toA), inB = new Map(toB), out = []
  let i = 0, ai = 0, bi = 0
  const chunk = (oEnd, aEnd, bEnd) => {
    const oPart = o.slice(i, oEnd), aPart = a.slice(ai, aEnd), bPart = b.slice(bi, bEnd)
    if (same(aPart, oPart)) out.push(...bPart)
    else if (same(bPart, oPart) || same(aPart, bPart)) out.push(...aPart)
    else return false
    return true
  }
  for (let k = 0; k < o.length; k++) {
    if (!inA.has(k) || !inB.has(k)) continue
    // A base line both sides kept: everything before it is one region.
    if (!chunk(k, inA.get(k), inB.get(k))) return { conflict: true }
    out.push(o[k]); i = k + 1; ai = inA.get(k) + 1; bi = inB.get(k) + 1
  }
  if (!chunk(o.length, a.length, b.length)) return { conflict: true }
  return { text: out.join('\n') }
}

// Line counts for the panel: how many lines the change adds and removes.
export function lineDelta(before, after) {
  const o = before.split('\n'), a = after.split('\n'), pairs = matchLines(o, a, 10_000_000)
  if (!pairs) return { added: a.length, removed: o.length }
  return { added: a.length - pairs.length, removed: o.length - pairs.length }
}

// Where the change is on the agent's side, as [first, last] line numbers (1-based), for the chat memory; a pure
// deletion points at the line after it. null when nothing changed.
export function changedLines(base, agent) {
  if (base === agent) return null
  const o = base.split('\n'), a = agent.split('\n'), pairs = matchLines(o, a, 10_000_000)
  if (!pairs) return [1, a.length]
  let first = Infinity, last = 0, i = 0, j = 0
  const mark = line => { const at = Math.min(Math.max(line, 1), a.length); first = Math.min(first, at); last = Math.max(last, at) }
  for (const [x, y] of [...pairs, [o.length, a.length]]) {
    if (i < x && j === y) mark(j + 1)
    while (j < y) mark(++j)
    i = x + 1; j = y + 1
  }
  return last ? [first, last] : null
}

// The change as lines for the panel: removed, added and a little unchanged text around them, in hunks. Bounded, so
// a huge rewrite stays a small record: at most `lines` lines in all (`more` says some were left out), each cut to
// `chars` characters.
export function lineDiff(base, agent, { context = 2, lines = 200, chars = 300 } = {}) {
  if (base === agent) return { hunks: [], more: false }
  const o = base.split('\n'), a = agent.split('\n'), pairs = matchLines(o, a, 10_000_000) || []
  const ops = []
  let i = 0, j = 0
  for (const [x, y] of [...pairs, [o.length, a.length]]) {
    while (i < x) ops.push(['-', o[i], i++, j])
    while (j < y) ops.push(['+', a[j], i, j++])
    if (x < o.length) ops.push([' ', o[i], i++, j++])
  }
  const keep = new Uint8Array(ops.length)
  ops.forEach((op, index) => { if (op[0] !== ' ') for (let k = Math.max(0, index - context); k <= Math.min(ops.length - 1, index + context); k++) keep[k] = 1 })
  const cut = text => (text.length > chars ? text.slice(0, chars - 1) + '\u2026' : text)
  const hunks = []
  let count = 0, more = false, open = null
  for (let index = 0; index < ops.length; index++) {
    if (!keep[index]) { open = null; continue }
    if (count >= lines) { more = true; break }
    const [kind, text, baseAt, agentAt] = ops[index]
    if (!open) hunks.push(open = { baseLine: baseAt + 1, agentLine: agentAt + 1, lines: [] })
    open.lines.push([kind, cut(text)]); count++
  }
  return { hunks, more }
}
