import { onlinePdfSources } from './online-sources.js?v=0.24.0-reader-agent-1';
export const READER_VERSION = '0.21.0';
export function readerSources(paper, role) {
  const sources = [];
  if (paper.pdf) sources.push({ id: 'pdf', kind: 'pdf', label: 'Paper PDF' });
  if (role !== 'visitor') {
    for (const source of onlinePdfSources(paper)) sources.push({ id: 'online:' + source.id, kind: 'online', sourceId: source.id, label: 'Online · ' + source.label });
    if (paper.slides) sources.push({ id: 'slides', kind: 'slides', label: 'Uploaded slides' });
    if (paper.generatedSlides) sources.push({ id: 'generated-slides', kind: 'generated-slides', label: 'Generated slides' });
  }
  return sources;
}
export function attachmentUrl(paperId, kind = 'pdf', sourceId = '') {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(paperId) || !['pdf','slides','online','generated-slides'].includes(kind)) throw new Error('Invalid paper attachment');
  if (kind === 'generated-slides') return `/api/papers/${paperId}/generated-slides/pdf`;
  if (kind === 'online') {
    if (!['official','arxiv'].includes(sourceId)) throw new Error('Choose a supported public PDF source');
    return `/api/papers/${paperId}/online-pdf?source=${sourceId}`;
  }
  return `/api/papers/${paperId}/${kind}`;
}
export function readerProgressKey(accountId, paper, kind = 'pdf', source) {
  if (!accountId) throw new Error('Sign in before opening the reader');
  if (kind === 'online') {
    const chosen = onlinePdfSources(paper).find(item => item.id === source?.id && item.url === source?.url);
    if (!chosen) throw new Error('No supported online PDF source');
    attachmentUrl(paper.id, kind, chosen.id);
    return `litralib-reader:${encodeURIComponent(accountId)}:${paper.id}:online:${encodeURIComponent(chosen.url)}`;
  }
  attachmentUrl(paper.id, kind);
  const attachment = kind === 'generated-slides' ? paper.generatedSlides : kind === 'slides' ? paper.slides : paper.pdf;
  if (!attachment) throw new Error('No attachment available');
  return `litralib-reader:${encodeURIComponent(accountId)}:${paper.id}:${kind}:${encodeURIComponent(JSON.stringify([attachment.storedName, attachment.uploadedAt || attachment.createdAt, attachment.size]))}`;
}
export function normalizedReadingPosition(input = {}, pageCount = 1) {
  const page = Number(input.page);
  const scale = String(input.scale ?? 'page-width');
  return {
    page: Number.isFinite(page) ? Math.max(1, Math.min(Math.floor(page), pageCount)) : 1,
    scale: ['page-width','page-fit','1','1.5','2'].includes(scale) ? scale : 'page-width',
    ...(Object.hasOwn(input, 'offset') ? { offset: Number.isFinite(Number(input.offset)) ? Math.max(0, Math.min(1, Number(input.offset))) : 0 } : {}),
  };
}
