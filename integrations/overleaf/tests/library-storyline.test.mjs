import test from 'node:test'
import assert from 'node:assert/strict'
import { validStoryline } from '../module/references/library.mjs'

test('the storyline keeps a kept highlight\'s quote reference and drops one that is not well formed', () => {
  const PAPER = '11111111-2222-4333-8444-555555555555', NOTE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', F = 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const [section] = validStoryline([{ id: 'related', title: 'Related work', points: [
    { id: F, note: 'KernelGAN', quote: { paperId: PAPER.toUpperCase(), annotationId: NOTE, page: 3, extra: 'x' } },
    { id: 'question', note: '', quote: { paperId: '../x', annotationId: NOTE } },
  ] }])
  assert.deepEqual(section.points, [{ id: F, note: 'KernelGAN', quote: { paperId: PAPER, annotationId: NOTE, page: 3 } }, { id: 'question', note: '' }])
})
