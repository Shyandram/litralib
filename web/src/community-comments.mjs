import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { annotationDocument, validateSelectionRects } from './reader-annotations.mjs';
import { onlinePdfSources } from '../public/online-sources.js';

const memberRoles = ['admin', 'editor', 'editor-pro', 'user', 'user-pro'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fail = (message, status = 400, code = 'INVALID_COMMENT') => Object.assign(new Error(message), { status, code });
const stamp = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';
export const COMMENT_MAX_LENGTH = 2000;
export const COMMENT_QUOTE_LIMIT = 1500;
const ANCHOR_SOURCES = ['pdf', 'online:official', 'online:arxiv'];
// A quoted passage a top-level paper comment is about: the document version (source and the reader's PDF
// fingerprint), the page, the selected text and its regions on that page. Throws on anything else.
export function normalizeCommentAnchor(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Choose a passage in the paper to quote.');
  let document;
  try { document = annotationDocument(value.source, value.fingerprint); } catch { throw fail('Choose a passage in the paper to quote.'); }
  if (!ANCHOR_SOURCES.includes(document.source)) throw fail('Quote a passage from the paper itself, not its slides.');
  if (!Number.isInteger(value.page) || value.page < 1 || value.page > 10_000) throw fail('Choose a valid page for the quoted passage.');
  const quote = typeof value.quote === 'string' ? value.quote.replace(/\u0000/g, '').trim() : '';
  if (!quote || quote.length > COMMENT_QUOTE_LIMIT) throw fail(`Quote 1–${COMMENT_QUOTE_LIMIT} characters of the paper.`);
  let rects;
  try { rects = validateSelectionRects(value.rects); } catch (error) { throw fail(error.message); }
  if (!rects.length) throw fail('Select the quoted passage on its page.');
  return { ...document, page: value.page, quote, rects };
}
// @mentions: only people who already commented in this thread (owner's choice, 2026-11-08), so a mention
// never reveals a name the discussion does not already show. The client sees an opaque per-paper reference.
const ACCOUNT_ID = /^(?:admin|[a-f0-9-]{20,})$/i;
export const MENTION_LIMIT = 10;
export const mentionRef = (paperId, accountId) => crypto.createHash('sha256').update(`${paperId}:${accountId}`).digest('hex').slice(0, 16);
function threadPeople(paper, comments, identity) {
  return [...new Set(comments.filter(item => !item.deleted).map(item => item.accountId))].filter(id => id !== identity.accountId);
}
function resolveMentions(paper, comments, identity, refs) {
  if (refs === undefined || refs === null) return [];
  if (!Array.isArray(refs) || refs.length > MENTION_LIMIT || refs.some(ref => typeof ref !== 'string')) throw fail(`Mention at most ${MENTION_LIMIT} people.`);
  const people = new Map(threadPeople(paper, comments, identity).map(id => [mentionRef(paper.id, id), id]));
  const ids = [...new Set(refs)].map(ref => people.get(ref));
  if (ids.some(id => !id)) throw fail('You can mention only people who have commented in this discussion.');
  return ids;
}
// Whether this viewer can open the anchor's document: the uploaded PDF, or (not for visitors) an online copy.
export function canSeeAnchor(paper, anchor, identity) {
  if (anchor.source === 'pdf') return Boolean(paper?.pdf);
  return identity?.role !== 'visitor' && onlinePdfSources(paper ?? {}).some(item => anchor.source === `online:${item.id}`);
}
export function uploadedSlidesVersion(slides) {
  return slides?.storedName ? crypto.createHash('sha256').update(JSON.stringify([slides.storedName, slides.uploadedAt || '', slides.size || 0])).digest('hex') : '';
}
export function normalizeCommunityComments(input) {
  const result = [], seen = new Set();
  for (const item of Array.isArray(input) ? input.slice(0, 1000) : []) {
    if (!item || !uuid.test(item.id) || seen.has(item.id) || !['paper','slides'].includes(item.target) || !/^(?:admin|[a-f0-9-]{20,})$/i.test(item.accountId)) continue;
    const createdAt = stamp(item.createdAt), updatedAt = stamp(item.updatedAt) || createdAt;
    const version = item.target === 'slides' && /^[a-f0-9]{64}$/.test(item.version) ? item.version : '';
    const body = typeof item.body === 'string' ? item.body.trim().slice(0, COMMENT_MAX_LENGTH) : '';
    if (!createdAt || (item.target === 'slides' && !version) || (!item.deleted && !body)) continue;
    seen.add(item.id);
    let anchor = null;
    if (item.anchor && item.target === 'paper' && !uuid.test(item.parentId)) { try { anchor = normalizeCommentAnchor(item.anchor); } catch { anchor = null; } }
    const mentions = !item.deleted && Array.isArray(item.mentions) ? [...new Set(item.mentions.filter(id => typeof id === 'string' && ACCOUNT_ID.test(id)))].slice(0, MENTION_LIMIT) : [];
    result.push({ id:item.id, target:item.target, version, accountId:item.accountId, body:item.deleted ? '' : body, parentId:uuid.test(item.parentId) ? item.parentId : '', createdAt, updatedAt, deleted:Boolean(item.deleted), ...(anchor && !item.deleted ? { anchor } : {}), ...(mentions.length ? { mentions } : {}) });
  }
  for (const item of result) {
    if (item.parentId && !result.some(parent => parent.id === item.parentId && !parent.parentId && parent.target === item.target && parent.version === item.version)) item.parentId = '';
  }
  return result;
}
export function communityThread(paper, target, identity) {
  if (!paper) throw fail('Paper not found.',404,'PAPER_NOT_FOUND');
  if (!['paper','slides'].includes(target)) throw fail('Only papers and uploaded slides have community discussions.');
  if (target === 'slides' && identity.role === 'visitor') throw fail('Visitors cannot access uploaded slides or their discussion.',403,'SLIDES_FORBIDDEN');
  if (target === 'slides' && !paper.slides?.storedName) throw fail('No uploaded slides are available for this paper.',404,'SLIDES_NOT_FOUND');
  const version = target === 'slides' ? uploadedSlidesVersion(paper.slides) : '';
  const comments = (paper.communityComments || []).filter(item => item.target === target && item.version === version);
  return { target, version, comments, canComment:memberRoles.includes(identity.role) };
}
function presentComment(item, comments, identity, authorLabel, paper) {
  const mine = item.accountId === identity.accountId, parent = comments.find(comment => comment.id === item.parentId);
  return {
    id:item.id, body:item.body, parentId:item.parentId, createdAt:item.createdAt, updatedAt:item.updatedAt, deleted:item.deleted,
    author:{ name:item.deleted ? 'Removed comment' : authorLabel(item.accountId), isYou:mine && !item.deleted },
    replyTo:parent ? {id:parent.id, author:parent.deleted ? 'Removed comment' : authorLabel(parent.accountId), excerpt:parent.deleted ? '' : parent.body.slice(0,120)} : null,
    // The quoted passage, for viewers who can open its document; others learn only that a passage is quoted.
    mentions:item.deleted ? [] : (item.mentions ?? []).map(id => ({ name:authorLabel(id), isYou:id === identity.accountId })),
    anchor:item.anchor && !item.deleted ? (canSeeAnchor(paper, item.anchor, identity) ? structuredClone(item.anchor) : { source:item.anchor.source, page:item.anchor.page, restricted:true }) : null,
    permissions:{ canEdit:!item.deleted && mine && memberRoles.includes(identity.role), canDelete:!item.deleted && (mine || identity.role === 'admin') && memberRoles.includes(identity.role) },
  };
}
export function communityCommentsPage(paper, target, identity, { before = '', limit = 30, authorLabel = () => 'Member' } = {}) {
  const thread = communityThread(paper,target,identity);
  const count = Number(limit);
  if (!Number.isInteger(count) || count < 1 || count > 50) throw fail('Choose between 1 and 50 comments.');
  const index = before ? thread.comments.findIndex(item => item.id === before) : thread.comments.length;
  if (index < 0) throw fail('The earlier-comment cursor is no longer available. Refresh the discussion.');
  const items = thread.comments.slice(Math.max(0,index-count),index);
  // Members get the people they can mention: those who commented in this thread, under an opaque reference.
  const people = thread.canComment ? threadPeople(paper, thread.comments, identity).map(id => ({ ref:mentionRef(paper.id, id), name:authorLabel(id) })) : [];
  return { target, version:thread.version, canComment:thread.canComment, total:thread.comments.length, people, comments:items.map(item => presentComment(item,thread.comments,identity,authorLabel,paper)), nextBefore:index>count ? items[0].id : '' };
}
export function writeCommunityComment(store, paperId, target, identity, operation, input = {}, commentId = '', readerPaper = paper => paper) {
  if (!memberRoles.includes(identity.role)) throw fail('Visitor access is read-only.',403,'COMMENTS_READ_ONLY');
  return store.changeCommunityComments(paperId,(paper,items)=>{
    const thread = communityThread({...paper,communityComments:items},target,identity);
    if (target === 'slides' && input.version !== thread.version) throw fail('These slides were replaced. Refresh the discussion before posting.',409,'SLIDES_CHANGED');
    const now = new Date().toISOString();
    if (operation === 'create') {
      if (items.length >= 1000) throw fail('This paper has reached its comment limit.',409,'COMMENTS_FULL');
      const body = typeof input.body === 'string' ? input.body.trim() : '';
      if (!body || body.length > COMMENT_MAX_LENGTH) throw fail(`Write a comment of 1–${COMMENT_MAX_LENGTH} characters.`);
      const parent = input.parentId ? thread.comments.find(item=>item.id===input.parentId && !item.deleted) : null;
      if (input.parentId && !parent) throw fail('The comment you are replying to is no longer available.',409,'COMMENT_CHANGED');
      // Only a new thread on the paper quotes a passage; replies belong to their thread's passage.
      let anchor = null;
      if (input.anchor !== undefined && input.anchor !== null) {
        if (target !== 'paper' || parent) throw fail('Only a new paper comment can quote a passage.');
        anchor = normalizeCommentAnchor(input.anchor);
        if (!canSeeAnchor(readerPaper(paper), anchor, identity)) throw fail('That document is not available to quote.',403,'COMMENT_ANCHOR_FORBIDDEN');
      }
      const mentions = resolveMentions(paper, thread.comments, identity, input.mentions);
      const item = {id:crypto.randomUUID(),target,version:thread.version,accountId:identity.accountId,body,parentId:parent?.parentId || parent?.id || '',createdAt:now,updatedAt:now,deleted:false,...(anchor ? { anchor } : {}),...(mentions.length ? { mentions } : {})};
      return {items:[...items,item],result:{id:item.id}};
    }
    const current = thread.comments.find(item=>item.id===commentId && !item.deleted);
    if (!current) throw fail('Comment not found.',404,'COMMENT_NOT_FOUND');
    if (current.accountId !== identity.accountId && !(operation === 'delete' && identity.role === 'admin')) throw fail('You can change only your own comments. Admins can remove comments.',403,'COMMENT_FORBIDDEN');
    if (input.updatedAt !== current.updatedAt) throw fail('This comment changed. Refresh before editing or removing it.',409,'COMMENT_CHANGED');
    let body = '';
    if (operation === 'edit') {
      body = typeof input.body === 'string' ? input.body.trim() : '';
      if (!body || body.length > COMMENT_MAX_LENGTH) throw fail(`Write a comment of 1–${COMMENT_MAX_LENGTH} characters.`);
    } else if (operation !== 'delete') throw fail('Unsupported comment action.');
    if (input.anchor !== undefined) throw fail('A comment keeps the passage it was posted with.');
    const updated = {...current,body,updatedAt:new Date(Math.max(Date.now(),Date.parse(current.updatedAt)+1)).toISOString(),deleted:operation==='delete'};
    if (updated.deleted) { delete updated.anchor; delete updated.mentions; }
    else if (input.mentions !== undefined) { const mentions = resolveMentions(paper, thread.comments, identity, input.mentions); if (mentions.length) updated.mentions = mentions; else delete updated.mentions; }
    return {items:items.map(item=>item.id===current.id ? updated : item),result:{id:current.id}};
  });
}

// Quoted passages on one document version, for the reader to highlight: top-level, not removed, visible here.
export function communityAnchors(paper, identity, source, fingerprint) {
  const thread = communityThread(paper, 'paper', identity);
  return thread.comments.filter(item => item.anchor && !item.deleted && !item.parentId && item.anchor.source === source && item.anchor.fingerprint === fingerprint && canSeeAnchor(paper, item.anchor, identity))
    .map(item => ({ id:item.id, page:item.anchor.page, rects:item.anchor.rects }));
}

// "For you": comments by others that reply in a thread you wrote in, or mention you, across the library, newest
// first. `unread` counts those after `since` (the last time you opened the list). Members only.
export function discussionInbox(papers, identity, { since = '', authorLabel = () => 'Member', limit = 30 } = {}) {
  if (!memberRoles.includes(identity.role)) return { items: [], unread: 0 };
  const items = [];
  for (const paper of papers) {
    const comments = paper.communityComments || [];
    if (!comments.length) continue;
    const mine = new Set(comments.filter(item => item.accountId === identity.accountId && !item.deleted).map(item => item.parentId || item.id));
    for (const item of comments) {
      if (item.deleted || item.accountId === identity.accountId) continue;
      const mentioned = (item.mentions ?? []).includes(identity.accountId), reply = Boolean(item.parentId) && mine.has(item.parentId);
      if (!mentioned && !reply) continue;
      items.push({ paperId: paper.id, paperTitle: paper.title, commentId: item.id, target: item.target, kind: mentioned ? 'mention' : 'reply', author: authorLabel(item.accountId), excerpt: item.body.slice(0, 140), createdAt: item.createdAt });
    }
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items: items.slice(0, limit), unread: items.filter(item => !since || item.createdAt > since).length };
}

// The time each account last opened its "for you" list; a new account starts at its first check, so the
// existing history does not all count as new.
export class DiscussionSeen {
  constructor({ file }) { this.file = file; this.data = { version: 1, seen: {} }; this.queue = Promise.resolve(); }
  async initialize() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return; throw new Error('Could not read discussion read times.'); }
    if (raw?.version !== 1 || !raw.seen || typeof raw.seen !== 'object' || Array.isArray(raw.seen)) throw new Error('Could not read discussion read times.');
    this.data = { version: 1, seen: Object.fromEntries(Object.entries(raw.seen).filter(([id, at]) => ACCOUNT_ID.test(id) && stamp(at)).slice(0, 5000)) };
  }
  get(accountId) { return this.data.seen[accountId] ?? ''; }
  async mark(accountId, at = new Date().toISOString()) {
    this.data.seen[accountId] = at;
    const snapshot = JSON.stringify(this.data);
    const task = this.queue.catch(() => {}).then(async () => {
      const temp = `${this.file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try { await fs.writeFile(temp, snapshot, { mode: 0o600 }); await fs.rename(temp, this.file); }
      catch (error) { await fs.rm(temp, { force: true }); throw error; }
    });
    this.queue = task.catch(() => {});
    return task;
  }
}
