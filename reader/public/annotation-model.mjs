export const MARK_KINDS = ['highlight', 'underline', 'strikeout', 'note'];
export const MARK_COLORS = [
  'yellow',
  'green',
  'blue',
  'pink',
  'purple',
  'orange',
];
export function markKind(annotation) {
  return annotation.kind || (annotation.rects?.length ? 'highlight' : 'note');
}
export function validateAnnotations(input) {
  if (!Array.isArray(input) || input.length > 500)
    throw new Error('At most 500 annotations are allowed per document.');
  const ids = new Set();
  return input.map((annotation) => {
    if (!annotation || typeof annotation !== 'object')
      throw new Error('Invalid annotation.');
    const allowed = [
      'id',
      'kind',
      'page',
      'quote',
      'comment',
      'color',
      'rects',
      'createdAt',
      'updatedAt',
    ];
    if (Object.keys(annotation).some((key) => !allowed.includes(key)))
      throw new Error('Unknown annotation field.');
    const {
      id,
      page,
      quote = '',
      comment = '',
      color = 'yellow',
      rects = [],
      createdAt,
      updatedAt = createdAt,
    } = annotation;
    const kind = markKind(annotation);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || ids.has(id))
      throw new Error('Invalid or duplicate annotation ID.');
    ids.add(id);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000)
      throw new Error('Invalid page.');
    if (!MARK_KINDS.includes(kind) || !MARK_COLORS.includes(color))
      throw new Error('Invalid annotation style or color.');
    if (
      typeof quote !== 'string' ||
      quote.length > 6000 ||
      typeof comment !== 'string' ||
      comment.length > 4000
    )
      throw new Error('Annotation text is too long.');
    if (
      !Number.isSafeInteger(createdAt) ||
      createdAt < 0 ||
      !Number.isSafeInteger(updatedAt) ||
      updatedAt < 0
    )
      throw new Error('Invalid timestamp.');
    if (
      !Array.isArray(rects) ||
      rects.length > 100 ||
      (kind !== 'note' && !rects.length)
    )
      throw new Error('Invalid annotation rectangles.');
    const normalized = rects.map((rect) => {
      if (
        !rect ||
        Object.keys(rect).sort().join(',') !== 'height,width,x,y' ||
        !['x', 'y', 'width', 'height'].every((key) =>
          Number.isFinite(rect[key]),
        )
      )
        throw new Error('Invalid rectangle.');
      const { x, y, width, height } = rect;
      if (
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > 1.001 ||
        y + height > 1.001
      )
        throw new Error('Rectangle lies outside the page.');
      return { x, y, width, height };
    });
    return {
      id,
      kind,
      page,
      quote,
      comment,
      color,
      rects: normalized,
      createdAt,
      updatedAt,
    };
  });
}
