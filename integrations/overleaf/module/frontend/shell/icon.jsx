// SPDX-License-Identifier: AGPL-3.0-only
// Line glyphs for the Lattice chrome, from Phosphor (MIT), which the pinned Overleaf already depends on.
// 14px in the chrome, 16px on a default control (Lattice "Icons"); secondary ink comes from CSS.
import { TreeStructure, MagnifyingGlass, Robot, Books, FilePdf, ChatsCircle, X, SidebarSimple, ClockCounterClockwise,
  GearSix, Check, Warning, CircleNotch, Play, CaretDown, BookOpen, ArrowLeft, Sparkle, PaperPlaneRight,
  ArrowCounterClockwise, Stop, Columns, FileText, Info, ArrowsClockwise, WifiSlash, Users, Plus, Quotes, ChatCenteredText,
  Copy, Code, ArrowSquareOut, ListNumbers, ArrowRight, ArrowClockwise, Lightbulb, ListChecks } from '@phosphor-icons/react'

const glyphs = {
  account_tree: TreeStructure, search: MagnifyingGlass, smart_toy: Robot, library_books: Books, picture_as_pdf: FilePdf,
  forum: ChatsCircle, close: X, sidebar: SidebarSimple, history: ClockCounterClockwise, settings: GearSix, check: Check,
  warning: Warning, spinner: CircleNotch, play: Play, caret: CaretDown, library: BookOpen, back: ArrowLeft, sparkle: Sparkle,
  send: PaperPlaneRight, undo: ArrowCounterClockwise, redo: ArrowClockwise, stop: Stop, columns: Columns, file: FileText, info: Info,
  refresh: ArrowsClockwise, offline: WifiSlash, users: Users, plus: Plus, quote: Quotes, review: ChatCenteredText,
  argument: Lightbulb, fact_check: ListChecks, copy: Copy, code: Code, external: ArrowSquareOut, list: ListNumbers, forward: ArrowRight,
}

export default function Icon({ name, size = 14, className, label }) {
  const Glyph = glyphs[name] || Info
  return <Glyph size={size} weight="regular" className={['lt-glyph', name === 'spinner' ? 'lt-spin' : '', className].filter(Boolean).join(' ')}
    aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />
}
