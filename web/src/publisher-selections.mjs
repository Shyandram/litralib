import { randomUUID } from 'node:crypto';
import { paperDoi } from './doi-pdf.mjs';
import { selectionError } from '../public/publisher-pdf.js';

const fail = (message, status) => Object.assign(new Error(message), { status, code: 'PUBLISHER_SELECTION' });

// One explicit grant per owner, separate from both publisher retrieval and the shared index.
export class PublisherSelections {
  #grants = new Map();
  constructor(now = Date.now) { this.now = now; }

  share(paper, accountId, tokenId, pages) {
    const doi = paperDoi(paper);
    const error = selectionError(doi, pages);
    if (error) throw fail(error, 422);
    const id = randomUUID();
    const paperId = paper.id;
    const expiresAt = this.now() + 300_000;
    clearTimeout(this.#grants.get(accountId)?.timer);
    const timer = setTimeout(() => this.remove(accountId, id, paperId), 300_000);
    timer.unref();
    this.#grants.set(accountId, { id, tokenId, paperId, doi, pages, timer, expiresAt });
    return { id, expiresAt, count: pages.length };
  }

  remove(accountId, id, paperId) {
    const grant = this.#grants.get(accountId);
    if (grant && grant.id === id && grant.paperId === paperId) {
      clearTimeout(grant.timer);
      this.#grants.delete(accountId);
    }
  }

  revokeToken(accountId, tokenId) {
    const grant = this.#grants.get(accountId);
    if (grant && grant.tokenId === tokenId) this.remove(accountId, grant.id, grant.paperId);
  }

  read(paper, token, page) {
    const grant = this.#grants.get(token.accountId);
    if (!grant || grant.tokenId !== token.id || grant.paperId !== paper.id ||
        grant.doi !== paperDoi(paper) || grant.expiresAt <= this.now()) {
      throw fail('No active PDF selection for this paper and agent.', 404);
    }
    const text = grant.pages[page - 1];
    if (text === undefined) throw fail('Page outside document.', 400);
    return {
      source: 'selected_pdf', format: 'pdf', doi: grant.doi, page, count: grant.pages.length,
      text: text.slice(0, 32000), truncated: text.length > 32000,
    };
  }
}
