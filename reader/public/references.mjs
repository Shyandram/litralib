import { readerFetch } from './runtime.mjs';
import { resolvePdfDestination, referenceExcerpt } from './pdf-references.mjs';
import {
  citationIdentifiers,
  citationLinks,
} from './reference-identifiers.mjs';
const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const element = document.createElement(tag);
  element.textContent = text;
  if (cls) element.className = cls;
  return element;
};
export class ReferencePanel {
  constructor({ pdf, documentId, page, navigate }) {
    Object.assign(this, { pdf, documentId, page, navigate });
    this.cachedId = null;
    this.items = [];
    this.run = 0;
    this.lookupRun = 0;
    $('references-close').onclick = () => {
      $('references-dialog').close();
      this.lookupRun++;
      this.run++;
    };
    $('references-scan').onclick = () =>
      this.scan().catch(
        (error) => ($('references-status').textContent = error.message),
      );
    $('reference-query').oninput = () => {
      this.lookupRun++;
      $('reference-results').replaceChildren();
      $('reference-match-status').textContent = '';
      this.links();
    };
    $('reference-lookup').onclick = () => this.lookup();
  }
  open(reference) {
    this.lookupRun++;
    if (!$('references-dialog').open) $('references-dialog').showModal();
    if (this.cachedId !== this.documentId()) {
      this.items = [];
      this.cachedId = this.documentId();
      $('references-list').replaceChildren();
      $('reference-query').value = '';
      $('reference-results').replaceChildren();
      this.links();
      $('reference-match-status').textContent = '';
    }
    if (reference?.text) {
      $('reference-results').replaceChildren();
      $('reference-query').value = reference.text.slice(0, 2000);
      this.links();
      $('reference-match-status').textContent =
        'Identifier links below are extracted from this citation; database matches are checked only when you request them.';
    }
    $('references-status').textContent = this.pdf()
      ? 'Choose Read PDF references to inspect this paper’s embedded citation destinations.'
      : 'Open a PDF to inspect its references, or paste a citation for online lookup.';
  }
  links() {
    const text = $('reference-query').value;
    $('reference-links').replaceChildren();
    for (const link of citationLinks(text)) {
      const anchor = node('a', link.label, 'reference-link');
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.dataset.type = link.type;
      $('reference-links').append(anchor);
    }
  }
  async scan() {
    const pdf = this.pdf();
    if (!pdf) throw new Error('Open a PDF first.');
    const token = ++this.run;
    $('references-status').textContent = 'Reading reference text locally…';
    $('references-scan').disabled = true;
    try {
      const destinations = await pdf.getDestinations(),
        names = Object.keys(destinations || {})
          .filter((name) => /cite|bib|ref/i.test(name))
          .slice(0, 100),
        cache = new Map(),
        items = [];
      const content = async (page) => {
        if (!cache.has(page.pageNumber))
          cache.set(page.pageNumber, await page.getTextContent());
        return cache.get(page.pageNumber);
      };
      for (const name of names) {
        try {
          const target = await resolvePdfDestination(pdf, destinations[name]),
            text = referenceExcerpt((await content(target.page)).items, {
              x: target.x,
              y: target.y,
              width: target.page.view[2] - target.page.view[0],
            });
          if (text)
            items.push({
              label: name,
              text,
              page: target.pageNumber,
              destination: destinations[name],
            });
        } catch {
          /* An unusable destination does not hide other references. */
        }
      }
      // Some PDFs resolve named destinations individually but do not enumerate them.
      // Inspect embedded citation links before falling back to numbered text.
      if (!items.length) {
        const seen = new Set();
        for (
          let number = 1;
          number <= Math.min(pdf.numPages, 200) && items.length < 100;
          number++
        ) {
          if (token !== this.run || pdf !== this.pdf()) return;
          const page = await pdf.getPage(number);
          for (const annotation of await page.getAnnotations()) {
            const destination = annotation.dest;
            if (
              typeof destination !== 'string' ||
              !/cite|bib|ref/i.test(destination) ||
              seen.has(destination)
            )
              continue;
            seen.add(destination);
            try {
              const target = await resolvePdfDestination(pdf, destination);
              const text = referenceExcerpt(
                (await content(target.page)).items,
                {
                  x: target.x,
                  y: target.y,
                  width: target.page.view[2] - target.page.view[0],
                },
              );
              if (text)
                items.push({
                  label: destination,
                  text,
                  page: target.pageNumber,
                  destination,
                });
              if (items.length >= 100) break;
            } catch {
              /* Broken citation links do not hide other references. */
            }
          }
        }
      }
      const linked = items.length > 0;
      if (!linked) {
        // Fallback is deliberately labeled as possible references, not verified bibliography parsing.
        for (
          let number = Math.max(1, pdf.numPages - 4);
          number <= pdf.numPages && items.length < 100;
          number++
        ) {
          const page = await pdf.getPage(number),
            text = await content(page);
          for (const item of text.items.filter((item) =>
            /^\s*(?:\[\d+\]|\d+\.)\s*/.test(item.str || ''),
          )) {
            const excerpt = referenceExcerpt(text.items, {
              x: item.transform[4],
              y: item.transform[5] + 5,
              width: page.view[2] - page.view[0],
            });
            if (items.length >= 100) break;
            if (excerpt)
              items.push({
                label: item.str.slice(0, 30),
                text: excerpt,
                page: number,
                destination: [
                  page.ref,
                  { name: 'XYZ' },
                  item.transform[4],
                  item.transform[5] + 5,
                  null,
                ],
              });
          }
        }
      }
      if (token !== this.run || pdf !== this.pdf()) return;
      this.items = items;
      this.render();
      $('references-status').textContent = items.length
        ? `${items.length} ${
            linked
              ? 'linked references'
              : 'possible numbered references from the final pages'
          } (up to 100 shown; embedded-link scan covers the first 200 pages). Select one to inspect it; database results are separate.`
        : 'No usable linked or numbered references found. You can paste a citation or DOI for lookup. Author-year and scanned bibliographies may require manual selection.';
    } finally {
      $('references-scan').disabled = false;
    }
  }
  render() {
    $('references-list').replaceChildren();
    for (const item of this.items) {
      const card = node('article', '', 'reference-item');
      const choose = node(
        'button',
        `Page ${item.page} · ${item.text.slice(0, 160)}`,
      );
      choose.type = 'button';
      choose.onclick = () => {
        $('reference-query').value = item.text.slice(0, 2000);
        this.lookupRun++;
        $('reference-results').replaceChildren();
        $('reference-match-status').textContent = '';
        this.links();
      };
      const jump = node('button', 'Go to PDF reference');
      jump.type = 'button';
      jump.onclick = async () => {
        $('references-dialog').close();
        try {
          await this.navigate(item);
        } catch (error) {
          this.open();
          $('references-status').textContent = error.message;
        }
      };
      card.append(choose, jump);
      $('references-list').append(card);
    }
  }
  async lookup() {
    const query = $('reference-query').value.trim();
    if (!query) {
      $('reference-match-status').textContent =
        'Choose or paste a citation first.';
      return;
    }
    const token = ++this.lookupRun;
    $('reference-lookup').disabled = true;
    $('reference-match-status').textContent = 'Checking Crossref…';
    $('reference-results').replaceChildren();
    try {
      const { doi } = citationIdentifiers(query),
        response = await readerFetch('/api/references/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(doi ? { doi } : { query }),
        }),
        result = await response.json();
      if (!response.ok)
        throw new Error(result.error || 'Database lookup is unavailable.');
      if (token !== this.lookupRun) return;
      $('reference-match-status').textContent = result.records.length
        ? result.match === 'doi'
          ? 'Crossref record for this DOI. Check the title before using it.'
          : 'Possible Crossref matches — confirm title, authors and year. These are not automatic matches.'
        : 'No matching Crossref record found. The search links above remain available.';
      for (const record of result.records) {
        const card = node('article', '', 'reference-result');
        card.append(
          node('strong', record.title),
          node(
            'p',
            [record.authors, record.year, record.venue]
              .filter(Boolean)
              .join(' · '),
          ),
        );
        const link = node(
          'a',
          'Open database record / publisher',
          'reference-link',
        );
        link.href = record.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        card.append(link, node('small', `DOI: ${record.doi}`));
        $('reference-results').append(card);
      }
    } catch (error) {
      if (token === this.lookupRun)
        $(
          'reference-match-status',
        ).textContent = `${error.message} You can still open the database search links above.`;
    } finally {
      $('reference-lookup').disabled = false;
    }
  }
}
