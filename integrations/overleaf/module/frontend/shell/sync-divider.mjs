// SPDX-License-Identifier: AGPL-3.0-only
// Which way the two SyncTeX arrows on the code/PDF divider point: at the side they jump to (sync-buttons.jsx).
export function syncArrows({ pdfFirst = false, rows = false } = {}) {
  const toPdf = rows ? (pdfFirst ? 'up' : 'down') : (pdfFirst ? 'left' : 'right')
  return { toPdf, toCode: { up: 'down', down: 'up', left: 'right', right: 'left' }[toPdf] }
}
