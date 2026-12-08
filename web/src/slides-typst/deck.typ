// LitraLib generated slides: a static template. Every word comes from deck.json as data (a string is drawn, never
// evaluated) and every image is a file the data names. Each layout measures its parts, picks the largest legible
// arrangement, and every page places exactly one <slide-metrics> entry describing what was drawn.
#let deck = json("deck.json")
#let ink = rgb("#14181f")
#let muted = rgb("#5b6573")
#let rule = rgb("#d5dae2")
#let panel = rgb("#f3f5f8")
#let accent = rgb("#5b3cc4")
#let X = 96pt
#let CW = 1728pt
#let CH = 834pt
#let BOTTOM = 1004pt
#let NONE = 999

#set page(width: 1920pt, height: 1080pt, margin: 0pt, fill: white)
#set text(font: ("Noto Sans", "Noto Sans CJK TC"), fill: ink, size: 24pt, top-edge: "ascender", bottom-edge: "descender", hyphenate: false)
#set par(leading: 0.16em, spacing: 0pt, justify: false)

// ---- measuring helpers -------------------------------------------------------------------------------------------
#let mh(c) = measure(c).height
// A long identifier may wrap at grapheme boundaries without changing its visible spelling.
#let break-runs(t, sz, width, weight: 400) = t.replace(regex("[^\\s\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Hangul}]+"), m => {
  if measure(text(size: sz * 1pt, weight: weight, m.text), width: 10000pt).width > width {
    m.text.clusters().join("\u{200b}")
  } else { m.text }
})
#let tb(t, size, w, lead: 0.16em, ..style) = block(width: w, { set par(leading: lead); text(size: size * 1pt, ..style, break-runs(t, size, w, weight: style.named().at("weight", default: 400))) })
#let probe(size, n, lead: 0.16em, ..style) = mh(block({ set par(leading: lead); text(size: size * 1pt, ..style, range(n).map(_ => [Ag]).join(linebreak())) }))
#let steps(from, to) = range(from, to - 1, step: -2)
#let largest(sizes, ok) = {
  for s in sizes { if ok(s) { return (size: s, ok: true) } }
  (size: sizes.last(), ok: false)
}
#let share(iw, ih) = calc.round((iw / 1pt) * (ih / 1pt) / (1728 * 834), digits: 4)
// Cuts text to n lines with "…", at a cluster (never inside a CJK character) and at a word end when there is one.
#let ellipsize(t, size, w, n, lead: 0.16em, ..style) = {
  let cap = probe(size, n, lead: lead, ..style) + 0.5pt
  let fits(x) = mh(tb(x, size, w, lead: lead, ..style)) <= cap
  if fits(t) { return t }
  let cl = t.clusters()
  let lo = 0
  let hi = cl.len()
  while hi - lo > 1 {
    let mid = calc.quo(lo + hi, 2)
    if fits(cl.slice(0, mid).join() + "…") { lo = mid } else { hi = mid }
  }
  let cut = if lo > 0 { cl.slice(0, lo).join() } else { "" }
  let words = cut.split(" ")
  if lo < cl.len() and cl.at(lo) != " " and words.len() > 1 and words.last().len() < 24 { cut = words.slice(0, -1).join(" ") }
  cut.trim() + "…"
}

// ---- small parts ---------------------------------------------------------------------------------------------------
#let label(t, fill: accent) = text(size: 24pt, weight: 700, fill: fill, tracking: 1.5pt, upper(t))
#let numlab(i, size: 28) = text(size: size * 1pt, weight: 700, fill: accent, (if i < 9 { "0" } else { "" }) + str(i + 1))
// "Label: rest" shows the label in the accent, so comparison cells read as pairs.
#let labelled(t, size, w) = {
  let at = t.position(": ")
  if at == none or at == 0 or at > 40 { return tb(t, size, w) }
  block(width: w, { set par(leading: 0.16em); text(size: size * 1pt, weight: 700, fill: accent, break-runs(t.slice(0, at + 1), size, w, weight: 700)); text(size: size * 1pt, " " + break-runs(t.slice(at + 2), size, w)) })
}
#let greek = (alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", tau: "τ", phi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ")
#let plain-symbol(t) = t.replace(regex("\\\\[()\\[\\]]"), "").replace(regex("\\\\([a-zA-Z]+)"), m => greek.at(m.captures.at(0), default: m.captures.at(0))).replace(regex("[{}]"), "")
#let source-line(f) = {
  let parts = ()
  if f.page != none { parts.push("paper page " + str(f.page)) }
  if f.label != "" { parts.push(f.label) }
  parts.push("original page region")
  "Source: " + parts.join(" / ") + (if f.caption != "" { ". " + f.caption } else { "" })
}
#let result(body, variant, min: NONE, overflow: false, share: 0, limited: false, figure: none, center: true, natural: none, at-max: false) = (natural: natural, atMax: at-max, body: body, variant: variant, min: min, overflow: overflow, share: share, limited: limited, figure: figure, center: center)

// ---- text: bullets, steps, comparison ------------------------------------------------------------------------------
#let lay-bullets(s, w, h) = {
  let items = s.bullets
  let n = items.len()
  if n == 0 { return result(none, "empty") }
  let numw = if n > 1 { 76pt } else { 0pt }
  let row(i, b, sz) = if n > 1 { grid(columns: (numw, w - numw), align: top, pad(top: calc.max(0, sz - 28) * 0.45pt, numlab(i)), tb(b, sz, w - numw)) } else { tb(b, sz, w) }
  let rows(sz) = stack(spacing: 40pt, ..items.enumerate().map(((i, b)) => row(i, b, sz)))
  let fit = largest(steps(40, 24), sz => mh(rows(sz)) <= h)
  if not fit.ok or mh(rows(fit.size)) >= 0.6 * CH { return result(rows(fit.size), "bullets", min: fit.size, overflow: not fit.ok) }
  // Sparse: each point on a panel card, the text up to 44 pt (never smaller than the plain rows used), the cards
  // together at least 64% of the content height.
  let gap = 24pt
  let inner = w - 2 * 56pt - 8pt
  let text-h(b, sz) = mh(if n > 1 { tb(b, sz, inner - numw) } else { tb(b, sz, inner) })
  let natural(sz) = calc.max(..items.map(b => text-h(b, sz))) + 64pt
  let big = largest(steps(44, fit.size), sz => natural(sz) * n + gap * (n - 1) <= h)
  if not big.ok { return result(rows(fit.size), "bullets", min: fit.size, at-max: true) }
  let cardh = calc.max(natural(big.size), (calc.min(h, 0.64 * CH) - gap * (n - 1)) / n)
  let card(i, b, sz) = block(width: w, height: cardh, fill: panel, stroke: (left: 8pt + accent), inset: (left: 56pt, right: 56pt, y: 32pt), align(horizon, if n > 1 { grid(columns: (numw, inner - numw), align: top, pad(top: calc.max(0, sz - 28) * 0.45pt, numlab(i)), tb(b, sz, inner - numw)) } else { tb(b, sz, inner) }))
  result(stack(spacing: gap, ..items.enumerate().map(((i, b)) => card(i, b, big.size))), "sparse", min: big.size, natural: items.map(b => text-h(b, big.size) + 64pt).sum() + gap * (n - 1), at-max: big.size == 44)
}

#let lay-steps(s, w, h) = {
  let items = s.bullets
  let n = items.len()
  let aw = 64pt
  let cw = (w - aw * (n - 1)) / n
  let inner = cw - 64pt
  let body(i, b, sz) = stack(spacing: 22pt, numlab(i, size: 32), tb(b, sz, inner))
  let natural(sz) = calc.max(..items.enumerate().map(((i, b)) => mh(body(i, b, sz)))) + 72pt
  let from = if natural(40) < 0.6 * CH { 44 } else { 40 }
  let fit = largest(steps(from, 24), sz => natural(sz) <= h)
  let ch = calc.min(h, calc.max(natural(fit.size), 0.64 * CH))
  let cells = ()
  for (i, b) in items.enumerate() {
    cells.push(block(width: cw, height: ch, fill: panel, inset: (x: 32pt, y: 36pt), body(i, b, fit.size)))
    if i < n - 1 { cells.push(align(center + horizon, text(size: 44pt, weight: 700, fill: accent, "→"))) }
  }
  let columns = range(2 * n - 1).map(i => if calc.rem(i, 2) == 0 { cw } else { aw })
  result(grid(columns: columns, ..cells), "steps", natural: natural(fit.size), at-max: fit.size == 44, min: fit.size, overflow: not fit.ok)
}

#let lay-comparison(s, w, h) = {
  let items = s.bullets
  let rows = calc.ceil(items.len() / 2)
  let gap = 32pt
  let cw = (w - gap) / 2
  let inner = cw - 80pt
  let row-h(sz, r) = calc.max(..items.slice(2 * r, calc.min(2 * r + 2, items.len())).map(b => mh(labelled(b, sz, inner)))) + 72pt
  let total(sz) = range(rows).map(r => row-h(sz, r)).sum() + gap * (rows - 1)
  let from = if total(40) < 0.6 * CH { 44 } else { 40 }
  let fit = largest(steps(from, 24), sz => total(sz) <= h)
  let stretch = calc.max(0pt, (calc.min(h, 0.64 * CH) - total(fit.size)) / rows)
  let heights = range(rows).map(r => row-h(fit.size, r) + stretch)
  let cells = items.enumerate().map(((i, b)) => block(width: cw, height: heights.at(calc.quo(i, 2)), fill: if calc.rem(i, 2) == 0 { panel } else { accent.lighten(92%) }, inset: (x: 40pt, y: 36pt), align(horizon, labelled(b, fit.size, inner))))
  result(grid(columns: (cw, cw), gutter: gap, ..cells), "comparison", natural: total(fit.size), at-max: fit.size == 44, min: fit.size, overflow: not fit.ok)
}

// ---- contributions and novelty -------------------------------------------------------------------------------------
#let lay-contributions(s, w, h) = {
  let items = s.items
  let n = items.len()
  // A name and its role form a reading pair. A row keeps long technical names
  // together and makes it clear which explanation belongs to each contribution.
  if n >= 2 and n <= 3 and items.all(it => it.name != "") {
    let gap = 24pt
    let lw = w * 0.38
    let rw = w - lw
    let name(i, it, k) = stack(spacing: 12pt, text(size: 26pt, weight: 700, fill: white, str(i + 1)),
      tb(it.name, calc.max(24, 44 - 2 * k), lw - 80pt, weight: 700, fill: white))
    let role(it, k) = tb(it.role, calc.max(24, 36 - 2 * k), rw - 96pt)
    let heights(k) = items.enumerate().map(((i, it)) => calc.max(mh(name(i, it, k)), mh(role(it, k))) + 48pt)
    let natural(k) = heights(k).sum() + gap * (n - 1)
    let k = 0
    while k < 10 and natural(k) > h { k += 1 }
    let extra = calc.max(0pt, (calc.min(h, 0.8 * CH) - natural(k)) / n)
    let rows = items.enumerate().map(((i, it)) => {
      let height = heights(k).at(i) + extra
      grid(columns: (lw, rw),
        block(width: lw, height: height, inset: (x: 40pt, y: 24pt), fill: accent, align(horizon, name(i, it, k))),
        block(width: rw, height: height, inset: (x: 48pt, y: 24pt), fill: panel, align(horizon, role(it, k))))
    })
    return result(stack(spacing: gap, ..rows), "contributions", min: calc.max(24, 36 - 2 * k), natural: natural(k), at-max: k == 0, overflow: natural(k) > h)
  }
  let cols = if n == 4 { 2 } else { calc.max(n, 1) }
  let rows = if n == 4 { 2 } else { 1 }
  let gap = 32pt
  let cw = (w - gap * (cols - 1)) / cols
  let inner = cw - 88pt
  let card-body(i, it, k) = {
    let name = it.at("name", default: "")
    let ns = calc.max(24, 44 - 2 * k)
    let parts = (numlab(i, size: 30),)
    if name != "" { parts.push(tb(name, ns, inner, weight: 700)) }
    parts.push(tb(it.at("role", default: ""), if name != "" { calc.max(24, 36 - 2 * k) } else { ns }, inner, weight: if name != "" { 400 } else { 700 }))
    stack(spacing: 22pt, ..parts)
  }
  let row-h(k, r) = calc.max(..items.enumerate().slice(r * cols, calc.min((r + 1) * cols, n)).map(((i, it)) => mh(card-body(i, it, k)))) + 88pt
  let natural(k) = range(rows).map(r => row-h(k, r)).sum() + gap * (rows - 1)
  let k = 0
  while k < 10 and natural(k) > h { k += 1 }
  let stretch = calc.max(0pt, (calc.min(h, 0.64 * CH) - natural(k)) / rows)
  let min = if items.any(it => it.at("name", default: "") != "") { calc.max(24, 36 - 2 * k) } else { calc.max(24, 44 - 2 * k) }
  let cards = items.enumerate().map(((i, it)) => block(width: cw, height: row-h(k, calc.quo(i, cols)) + stretch, fill: panel, inset: 44pt, align(horizon, card-body(i, it, k))))
  result(grid(columns: (cw,) * cols, gutter: gap, ..cards), "contributions", natural: natural(k), at-max: k == 0, min: min, overflow: natural(k) > h)
}

#let lay-novelty(s, w, h) = {
  let gap = 56pt
  let lw = w * 0.6 - gap / 2
  let rw = w - lw - gap
  let prior = s.prior
  let item(it, k) = stack(spacing: 12pt,
    tb(it.at("name", default: ""), calc.max(24, 44 - 2 * k), lw, weight: 700),
    tb(it.at("does", default: ""), calc.max(24, 40 - 2 * k), lw),
    tb("Falls short: " + it.at("gap", default: ""), calc.max(24, 40 - 2 * k), lw, fill: muted))
  let left-h(k) = prior.map(it => mh(item(it, k))).sum(default: 0pt) + 40pt * calc.max(0, prior.len() - 1)
  let k = 0
  while k < 10 and left-h(k) > h { k += 1 }
  let paper(sz) = stack(spacing: 24pt, label("This paper", fill: white), tb(s.thisPaper, sz, rw - 96pt, weight: 700, fill: white))
  let fit = largest(steps(44, 24), sz => mh(paper(sz)) + 96pt <= h)
  let natural = calc.max(left-h(k), mh(paper(fit.size)) + 96pt)
  let ph = calc.min(h, calc.max(natural, 0.68 * CH))
  let spread = if prior.len() > 1 { calc.min(96pt, (ph - left-h(k)) / (prior.len() - 1) + 40pt) } else { 0pt }
  let lhs = block(width: lw, height: ph, align(horizon, stack(spacing: calc.max(spread, 40pt), ..prior.map(it => item(it, k)))))
  let rhs = block(width: rw, height: ph, fill: accent, inset: 48pt, align(horizon, paper(fit.size)))
  result(grid(columns: (lw, rw), column-gutter: gap, lhs, rhs), "novelty", min: 24, natural: natural, at-max: k == 0 and fit.size == 44, overflow: left-h(k) > h or not fit.ok)
}

// ---- figure and headline-figure ------------------------------------------------------------------------------------
// Two candidates are measured: the note in a column beside the image (at least 520 pt) or under it. The one giving
// the larger image wins. The image steps 1.0 → 0.55 of its slot only when the note would fall under 24 pt.
#let lay-figure(s, w, h) = {
  let f = s.figure
  let fw = f.w * 1pt
  let fh = f.h * 1pt
  let headline = s.role == "headline-figure"
  let ctx = if headline { s.at("context", default: "") } else { "" }
  let gap = 48pt
  let has = s.note != ""
  let lab = label(if headline { "What to look at" } else { "Why it matters" })
  // Below: the context line, then the labelled note, under the image. Beside: the same in a column of ≥ 520 pt.
  let column(sz, nw) = {
    let parts = if ctx != "" { (tb(ctx, 26, nw, fill: muted), v(10pt)) } else { () }
    if has { parts += (lab, tb(s.note, sz, nw)) }
    stack(spacing: 14pt, ..parts)
  }
  let lower = has or ctx != ""
  let below-gap = 28pt
  let candidates = ()
  for k in (1, 0.85, 0.7, 0.55) {
    let room = if lower { mh(column(24, w)) + below-gap } else { 0pt }
    let sc = k * calc.max(0.01, calc.min(w / fw, (h - room) / fh))
    let fit = if lower { largest(steps(32, 24), sz => mh(column(sz, w)) <= h - fh * sc - below-gap) } else { (size: NONE, ok: true) }
    if fit.ok { candidates.push((variant: "figure-below", iw: fw * sc, ih: fh * sc, size: fit.size, nw: w)); break }
  }
  if lower {
    for k in (1, 0.85, 0.7, 0.55) {
      let sc = k * calc.min((w - 520pt - gap) / fw, h / fh)
      let nw = calc.min(w - fw * sc - gap, 760pt)
      let fit = largest(steps(32, 24), sz => mh(column(sz, nw)) <= h)
      if fit.ok { candidates.push((variant: "figure-beside", iw: fw * sc, ih: fh * sc, size: fit.size, nw: nw)); break }
    }
  }
  let overflow = candidates.len() == 0
  let c = if overflow { let sc = 0.55 * calc.min(w / fw, h / fh); (variant: "figure-below", iw: fw * sc, ih: fh * sc, size: 24, nw: w) } else { candidates.sorted(key: c => -(c.iw / 1pt) * (c.ih / 1pt)).first() }
  let img = image(f.file, width: c.iw)
  let main = if not lower { img }
    else if c.variant == "figure-beside" { grid(columns: (c.iw, c.nw), column-gutter: gap, align: horizon, img, column(c.size, c.nw)) }
    else { stack(spacing: below-gap, img, column(c.size, w)) }
  let full = calc.min(CW / fw, CH / fh)
  result(main, c.variant, min: calc.min(if has { 24 } else { NONE }, if ctx == "" { NONE } else { 26 }), overflow: overflow,
    at-max: true, share: share(c.iw, c.ih), limited: share(fw * full, fh * full) < 0.55, figure: f)
}

// ---- results ---------------------------------------------------------------------------------------------------------
#let weights(t) = range(t.columns.len()).map(c => calc.max(4, calc.min(28, calc.max(t.columns.at(c).clusters().len(), ..t.rows.map(r => r.cells.at(c, default: "").clusters().len())))))
#let make-table(t, rows, sz, pad, tw) = {
  let n = t.columns.len()
  let proportions = weights(t)
  let inner(c) = tw * proportions.at(c) / proportions.sum() - 28pt
  let best(r, c) = t.best.any(p => p.at(0) == r and p.at(1) == c)
  block(width: tw, table(
    columns: proportions.map(x => x * 1fr),
    stroke: (x, y) => (bottom: 1.5pt + rule),
    inset: (x: 14pt, y: pad),
    fill: (x, y) => if y == 0 { panel } else if rows.at(y - 1).self { accent.lighten(85%) } else { none },
    align: (x, y) => (if x == 0 { left } else { center }) + horizon,
    table.header(..t.columns.enumerate().map(((i, c)) => text(size: sz * 1pt, weight: 700, break-runs(c, sz, inner(i), weight: 700)))),
    ..rows.map(row => range(n).map(c => {
      let self = row.self and c == 0
      let weight = if best(row.original, c) or self { 700 } else { 400 }
      text(size: sz * 1pt, weight: weight, fill: if self { accent } else { ink }, break-runs(row.cells.at(c, default: ""), sz, inner(c), weight: weight))
    })).flatten()))
}
#let lay-results(s, w, h) = {
  let t = s.table
  t.rows = t.rows.enumerate().map(((i, row)) => (..row, original: i))
  let f = s.figure
  let ctx = s.at("context", default: "")
  let ctxb = if ctx != "" { tb(ctx, 26, w, fill: muted) } else { none }
  let hh = h - (if ctxb == none { 0pt } else { mh(ctxb) + 24pt })
  let reading = if s.bullets.len() > 0 { s.bullets.at(0) } else { "" }
  let column(tw, rows, sz, pad) = {
    let rs = calc.max(24, calc.min(sz, 28))
    if reading == "" { make-table(t, rows, sz, pad, tw) } else { stack(spacing: 28pt, make-table(t, rows, sz, pad, tw), tb(reading, rs, tw)) }
  }
  let padded(tw, rows, sz, room) = 12pt + calc.max(0pt, calc.min(22pt, (room - mh(column(tw, rows, sz, 12pt))) / (rows.len() + 1) / 2))
  let with-context(main) = if ctxb == none { main } else { stack(spacing: 24pt, ctxb, main) }
  let ctx-min = if ctxb == none { NONE } else { 26 }
  // Combined: the figure on the right at ≥ 0.45 of the content area; the table must fit beside it at ≥ 22 pt.
  if f != none and t.columns.len() <= 4 {
    let fw = f.w * 1pt
    let fh = f.h * 1pt
    let gap = 48pt
    let full = calc.min(CW / fw, CH / fh)
    let limited = share(fw * full, fh * full) < 0.45
    let note(nw) = if s.note != "" { tb(s.note, 24, nw) } else { none }
    for k in (1, 0.85, 0.7, 0.55) {
      let first = k * calc.min(w * 0.64 / fw, hh / fh)
      let nh = if s.note != "" { mh(note(fw * first)) + 16pt } else { 0pt }
      let sc = k * calc.min(w * 0.64 / fw, (hh - nh) / fh)
      let iw = fw * sc
      let ih = fh * sc
      if share(iw, ih) < 0.45 and not (limited and k == 1) { break }
      if ih + (if s.note != "" { mh(note(iw)) + 16pt } else { 0pt }) > hh { continue }
      let tw = w - iw - gap
      let fit = largest(steps(40, 22), sz => mh(column(tw, t.rows, sz, 12pt)) <= hh)
      if fit.ok {
        let rhs = if s.note != "" { stack(spacing: 16pt, image(f.file, width: iw), note(iw)) } else { image(f.file, width: iw) }
        let lhs = column(tw, t.rows, fit.size, padded(tw, t.rows, fit.size, hh))
        return result(with-context(grid(columns: (tw, iw), column-gutter: gap, align: top, lhs, rhs)), "table+figure", natural: (h - hh) + calc.max(mh(column(tw, t.rows, fit.size, 12pt)), mh(rhs)), at-max: fit.size == 40, min: calc.min(fit.size, ctx-min, if reading == "" { NONE } else { 28 }, if s.note != "" { 24 } else { NONE }), share: share(iw, ih), limited: limited, figure: f)
      }
    }
  }
  let fit = largest(steps(40, 22), sz => mh(column(w, t.rows, sz, 12pt)) <= hh)
  let rows = t.rows
  if not fit.ok {
    let priority(row) = if row.self { 0 } else if t.best.any(p => p.first() == row.original) { 1 } else { 2 }
    let ranked = rows.sorted(key: priority)
    let subset(n) = ranked.slice(0, n).sorted(key: row => row.original)
    let keep = rows.len() - 1
    while keep > 1 and mh(column(w, subset(keep), 22, 12pt)) > hh { keep -= 1 }
    rows = subset(calc.max(keep, 1))
  }
  result(with-context(column(w, rows, fit.size, padded(w, rows, fit.size, hh))), "table", natural: mh(with-context(column(w, rows, fit.size, 12pt))), at-max: fit.size == 40, min: calc.min(fit.size, ctx-min, if reading == "" { NONE } else { 28 }), overflow: not fit.ok)
}

// ---- equation and diagram --------------------------------------------------------------------------------------------
#let lay-equation(s, w, h) = {
  let eq = s.equation
  let file = if eq.svg != none { eq.svg } else { eq.jpg }
  let nat = measure(image(file))
  let walk = eq.view == "walkthrough"
  let colw = (w - 48pt) / 2
  let symbol(sym) = {
    let f = if sym.svg != none { sym.svg } else { sym.jpg }
    if f == none { return text(size: 30pt, style: "italic", plain-symbol(sym.text)) }
    let sz = measure(image(f))
    image(f, width: sz.width * calc.min(56pt / sz.height, 150pt / sz.width))
  }
  let lower(sz) = if walk {
    stack(spacing: 28pt, ..s.bullets.slice(0, calc.min(3, s.bullets.len())).enumerate().map(((i, b)) => grid(columns: (76pt, w - 76pt), align: top, pad(top: calc.max(0, sz - 28) * 0.45pt, numlab(i)), tb(b, sz, w - 76pt))))
  } else if eq.symbols.len() > 0 {
    grid(columns: (colw, colw), column-gutter: 48pt, row-gutter: 36pt, ..eq.symbols.map(sym => grid(columns: (170pt, colw - 170pt), align: horizon, symbol(sym), tb(sym.meaning, sz, colw - 170pt))))
  } else { none }
  let group(eh, sz) = {
    let sc = calc.min(eh / nat.height, calc.min(w, 1560pt) / nat.width)
    let parts = (align(center, image(file, width: nat.width * sc)), align(center, text(size: 24pt, fill: muted, eq.reference)))
    let low = lower(sz)
    if low != none {
      let heading = if walk { "Walk through the equation" } else { "Symbols / terms and their roles" }
      parts.push(pad(top: 24pt, stack(spacing: 12pt, label(heading), low)))
    }
    stack(spacing: 20pt, ..parts)
  }
  let sizes = steps(40, 24)
  for eh in (400pt, 340pt, 260pt, 220pt, 180pt, 140pt) {
    let fit = largest(sizes, sz => mh(block(width: w, group(eh, sz))) <= h)
    if fit.ok {
      let sc = calc.min(eh / nat.height, calc.min(w, 1560pt) / nat.width)
      return result(group(eh, fit.size), if walk { "equation-walkthrough" } else { "equation-symbols" }, min: 24, at-max: eh == 400pt and fit.size == 40, share: share(nat.width * sc, nat.height * sc))
    }
  }
  result(group(140pt, 24), if walk { "equation-walkthrough" } else { "equation-symbols" }, min: 24, overflow: true)
}

#let lay-diagram(s, w, h) = {
  let d = s.diagram
  let dw = d.w * 1pt
  let dh = d.h * 1pt
  let text-of = if s.bullets.len() > 0 { s.bullets.at(0) } else { "" }
  let explain(sz) = if text-of == "" { none } else { stack(spacing: 8pt, label("How to read the diagram"), tb(text-of, sz, w * 0.86)) }
  let room(sz) = if text-of == "" { 0pt } else { mh(explain(sz)) + 32pt }
  let fit = if text-of == "" { (size: NONE, ok: true) } else { largest(steps(44, 24), sz => room(sz) <= h * 0.34) }
  let size = if fit.ok { fit.size } else { 24 }
  let sc = calc.max(0.01, calc.min(w / dw, (h - room(size)) / dh))
  let img = image(d.file, width: dw * sc)
  result(if text-of == "" { img } else { stack(spacing: 32pt, img, explain(size)) }, "diagram", at-max: true, min: if text-of == "" { NONE } else { 24 }, overflow: room(size) > h * 0.6, share: share(dw * sc, dh * sc))
}

// ---- slides ----------------------------------------------------------------------------------------------------------
#let footer(l, r) = {
  if l != "" { place(top + left, dx: X, dy: 1040pt, text(size: 18pt, fill: muted, ellipsize(l, 18, CW - 220pt, 1))) }
  place(top + right, dx: -X, dy: 1040pt, text(size: 18pt, fill: muted, r))
}
#let bar(current) = place(top + left, dx: X, dy: 40pt, stack(dir: ltr, spacing: 48pt, ..deck.sections.map(name => if name == current { text(size: 22pt, weight: 700, fill: accent, name) } else { text(size: 22pt, fill: muted, name) })))
#let metrics(n, kind, r, min, used, overflow) = [#metadata((n: n, kind: kind, variant: r.variant, figureShare: r.share, limitedByAspect: r.limited, minText: min, atMax: r.atMax, contentFill: calc.round((if r.natural == none { used } else { r.natural }) / CH, digits: 4), overflow: overflow)) <slide-metrics>]
#let takeaway-of(s) = if s.takeaway != "" { s.takeaway } else if s.kind == "equation" and s.equation.view != "walkthrough" and s.bullets.len() > 0 { s.bullets.at(0) } else { "" }

// The title and takeaway block for one title size: where the content starts, and the sizes it used.
#let heading(s, ts) = {
  let title = tb(s.title, ts, CW, lead: 0.08em, weight: 700)
  let y = 80pt + mh(title)
  let take = takeaway-of(s)
  if take == "" { return (title: title, take: none, at: y, y0: y + 36pt, mins: (ts,)) }
  // R3: up to two lines, 30 → 24 pt; only beyond that is the line cut with "…".
  let fit = largest((30, 28, 26, 24), sz => mh(tb(take, sz, CW, lead: 0.1em, weight: 600)) <= probe(sz, 2, lead: 0.1em, weight: 600) + 0.5pt)
  let shown = if fit.ok { take } else { ellipsize(take, 24, CW, 2, lead: 0.1em, weight: 600) }
  let line = tb(shown, fit.size, CW, lead: 0.1em, weight: 600, fill: accent)
  (title: title, take: line, at: y + 10pt, y0: y + 10pt + mh(line) + 36pt, mins: (ts, fit.size))
}
#let lay(s, h) = { if s.kind == "figure" and s.figure != none { lay-figure(s, CW, h) }
  else if s.kind == "results" { lay-results(s, CW, h) }
  else if s.kind == "contributions" { lay-contributions(s, CW, h) }
  else if s.kind == "novelty" { lay-novelty(s, CW, h) }
  else if s.kind == "equation" { lay-equation(s, CW, h) }
  else if s.kind == "diagram" { lay-diagram(s, CW, h) }
  else if s.layout == "steps" and s.bullets.len() >= 2 { lay-steps(s, CW, h) }
  else if s.layout == "comparison" and s.bullets.len() >= 2 { lay-comparison(s, CW, h) }
  else { lay-bullets(s, CW, h) } }

#let content-slide(s) = context {
  bar(s.section)
  let sizes = (56, 52, 48, 44, 40)
  let ts = largest(sizes, sz => mh(tb(s.title, sz, CW, lead: 0.08em, weight: 700)) <= probe(sz, 2, lead: 0.08em, weight: 700) + 0.5pt).size
  let head = heading(s, ts)
  let r = lay(s, BOTTOM - head.y0)
  // The figure leads: when its share is short of 0.55 (and its shape allows more), a smaller title gives it room.
  for smaller in sizes.filter(sz => sz < ts) {
    if s.kind != "figure" or r.share >= 0.55 or r.limited { break }
    let next = heading(s, smaller)
    let again = lay(s, BOTTOM - next.y0)
    if again.share > r.share and not again.overflow { head = next; r = again }
  }
  place(top + left, dx: X, dy: 80pt, head.title)
  if head.take != none { place(top + left, dx: X, dy: head.at, head.take) }
  let h = BOTTOM - head.y0
  let used = if r.body == none { 0pt } else { mh(block(width: CW, r.body)) }
  let dy = if r.center and used < h { (h - used) / 2 } else { 0pt }
  place(top + left, dx: X, dy: head.y0, box(width: CW, height: h, clip: true, pad(top: dy, r.body)))
  footer(if r.figure != none { source-line(r.figure) } else if s.kind == "diagram" { s.at("source", default: "") } else { "" }, str(s.n) + " / " + str(deck.meta.total))
  metrics(s.n, s.kind, r, calc.min(..head.mins, r.min), used, r.overflow or used > h + 0.5pt or mh(head.title) > probe(40, 3, lead: 0.08em, weight: 700) + 0.5pt and ts == 40)
}

#let cover(s) = context {
  let id = s.identity
  let w = 1600pt
  let fit = largest((72, 64, 56, 48), sz => mh(tb(s.title, sz, w, lead: 0.08em, weight: 700)) <= probe(sz, 3, lead: 0.08em, weight: 700) + 0.5pt)
  let parts = (tb(s.title, fit.size, w, lead: 0.08em, weight: 700),)
  let mins = (fit.size,)
  if id != none {
    let gap = (v(24pt),)
    parts += gap
    if id.authors != "" { parts.push(tb(ellipsize(id.authors, 32, w, 3), 32, w)); mins.push(32) }
    let inst = id.institutions.map(i => i.name).filter(x => x != "")
    inst = if inst.len() > 0 { inst.join(" · ") } else { "" }
    if inst != "" { parts.push(tb(ellipsize(inst, 28, w, 2), 28, w, fill: muted)); mins.push(28) }
    let venue = (id.publication.name, id.publication.year).filter(x => x != "")
    venue = if venue.len() > 0 { venue.join(" | ") } else { "" }
    if venue != "" { parts.push(tb(venue, 28, w, weight: 700, fill: accent)); mins.push(28) }
    if id.url != "" { parts.push(tb(id.url, 22, w, fill: muted)); mins.push(22) }
  } else {
    parts.push(v(24pt))
    for b in s.bullets { parts.push(tb(b, 30, w, fill: muted)); mins.push(30) }
  }
  let group = stack(spacing: 20pt, ..parts)
  let used = mh(block(width: w, group))
  place(top + left, dx: X, dy: calc.max(80pt, (1080pt - used) / 2 - 40pt), group)
  footer("Generated by LitraLib from the paper · verify against the paper", deck.meta.createdAt)
  metrics(s.n, "cover", result(none, "cover"), calc.min(..mins), used, used > 900pt)
}

#for s in deck.slides {
  if s.kind == "cover" { cover(s) } else { content-slide(s) }
  pagebreak(weak: true)
}
