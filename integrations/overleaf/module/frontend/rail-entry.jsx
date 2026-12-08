// SPDX-License-Identifier: AGPL-3.0-only
import LibraryPanel from './library-panel'
export default {
  // Rail tabs draw unselected icons from Overleaf's unfilled subset font; book_5 is in it (library_books is not).
  key: 'litralib', icon: 'book_5', title: 'LitraLib',
  component: <LibraryPanel />,
}
