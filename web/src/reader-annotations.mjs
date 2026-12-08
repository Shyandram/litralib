import crypto from 'node:crypto';
import { onlinePdfSources } from '../public/online-sources.js';
import { canReadPi } from '../public/pi-permissions.js';

export const ANNOTATION_LIMIT = 500;
export const ANNOTATION_COLORS = ['yellow', 'green', 'blue', 'pink'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const reject = message => { throw Object.assign(new Error(message), { status: 400, code: 'ANNOTATION_INVALID' }); };
const string = (value, max, field) => {
  if (typeof value !== 'string' || value.length > max) reject(`${field} must be text of at most ${max} characters.`);
  return value.replace(/\u0000/g, '').trim();
};
export function annotationDocument(source, fingerprint) {
  if (!['pdf', 'slides', 'generated-slides', 'online:official', 'online:arxiv'].includes(source) || typeof fingerprint !== 'string' || !/^[a-f0-9]{16,128}$/i.test(fingerprint)) reject('Choose a valid reader document and PDF fingerprint.');
  return { source, fingerprint: fingerprint.toLowerCase() };
}
export function readerSourceRevision(paper, source) {
  if (!paper) return '';
  const attached = paper.pdf;
  const version = source === 'pdf' && attached?.storedName ? [attached.storedName, attached.uploadedAt || attached.createdAt, attached.size]
    : onlinePdfSources(paper).find(item => source === `online:${item.id}`)?.url;
  return version ? crypto.createHash('sha256').update(JSON.stringify(version)).digest('hex') : '';
}
export function canAnnotateDocument(paper, source, identity, insightsShared, generatedAvailable = false) {
  if (!identity || !['admin', 'editor', 'editor-pro', 'user', 'user-pro'].includes(identity.role)) return false;
  if (source === 'pdf') return Boolean(paper.pdf);
  if (source === 'slides') return Boolean(paper.slides);
  if (source === 'generated-slides') return generatedAvailable && canReadPi(identity.role, insightsShared);
  return onlinePdfSources(paper).some(item => source === `online:${item.id}`);
}
// Selection regions on one page, as fractions of the page (shared by annotations and quoted comments).
export function validateSelectionRects(input) {
  if (!Array.isArray(input) || input.length > 100) reject('The selection has too many regions. Select a shorter passage.');
  return input.map(rect => {
    if (!rect || ['x', 'y', 'width', 'height'].some(key => typeof rect[key] !== 'number' || !Number.isFinite(rect[key])) || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 || rect.x + rect.width > 1.001 || rect.y + rect.height > 1.001) reject('Selection coordinates must lie within the page.');
    const normalized = Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Math.round(rect[key] * 1e6) / 1e6]));
    if (!normalized.width || !normalized.height) reject('Selection regions are too small.');
    return normalized;
  });
}
export function validateAnnotation(input, previous) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject('Annotation must be an object.');
  const permitted = previous ? ['comment', 'color', 'updatedAt'] : ['source', 'fingerprint', 'kind', 'page', 'quote', 'comment', 'color', 'rects'];
  if (Object.keys(input).some(key => !permitted.includes(key))) reject('Unsupported annotation field. Ownership and document anchors cannot be changed.');
  if (previous && input.updatedAt !== previous.updatedAt) throw Object.assign(new Error('This annotation changed in another tab. Reload annotations before editing.'), { status: 409, code: 'ANNOTATION_CONFLICT' });
  const value = previous ? { ...previous, ...input } : input;
  const document = annotationDocument(value.source, value.fingerprint);
  if (!['highlight', 'note'].includes(value.kind) || !Number.isInteger(value.page) || value.page < 1 || value.page > 10_000) reject('Choose a valid annotation kind and page.');
  const quote = string(value.quote ?? '', 6000, 'Selected text'), comment = string(value.comment ?? '', 4000, 'Comment');
  const color = value.color ?? 'yellow'; if (!ANNOTATION_COLORS.includes(color)) reject('Choose an available highlight color.');
  const rects = validateSelectionRects(value.rects);
  if (value.kind === 'highlight' && (!quote || !rects.length)) reject('Select readable text on one page before highlighting.');
  if (value.kind === 'note' && (!comment || rects.length || quote)) reject('A page note needs a comment and no text selection.');
  const now = new Date().toISOString();
  return { id: previous?.id || crypto.randomUUID(), ...document, kind: value.kind, page: value.page, quote, comment, color, rects,
    ...(previous?.sourceRevision ? { sourceRevision: previous.sourceRevision, edition: previous.edition } : {}),
    createdAt: previous?.createdAt || now, updatedAt: previous ? new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString() : now };
}
export function normalizeAnnotationOwners(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 500) reject('Invalid annotation owners in backup.');
  return Object.fromEntries(Object.entries(input).map(([owner, items]) => {
    if ((owner !== 'admin' && !uuid.test(owner)) || !Array.isArray(items) || items.length > ANNOTATION_LIMIT) reject('Invalid annotation owner or annotation count in backup.');
    const seen = new Set();
    const annotations = items.map(item => {
      if (!uuid.test(item?.id) || seen.has(item.id) || !Number.isFinite(Date.parse(item.createdAt)) || !Number.isFinite(Date.parse(item.updatedAt))) reject('Invalid annotation identity or date in backup.');
      seen.add(item.id);
      const { id, createdAt, updatedAt, sourceRevision, edition, ...content } = item;
      if (sourceRevision !== undefined && (!/^[a-f0-9]{64}$/.test(sourceRevision) || !edition || typeof edition.title !== 'string')) reject('Invalid document provenance in backup.');
      return { ...validateAnnotation(content), id, createdAt, updatedAt, ...(sourceRevision ? { sourceRevision, edition } : {}) };
    });
    return [owner, annotations];
  }));
}
