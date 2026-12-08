const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function researchPageLink(paperIds = [], id = '', proposal = '') {
  const url = new URL('/research.html', location.origin);
  const ids = [...new Set(paperIds.filter((value) => UUID.test(value)))];
  if (ids.length > 12)
    throw new Error('Choose up to 12 papers for a research map.');
  if (ids.length) url.searchParams.set('papers', ids.join(','));
  if (UUID.test(id)) url.searchParams.set('id', id);
  // A proposal set opens straight in that map's review dialog.
  if (UUID.test(id) && UUID.test(proposal)) url.searchParams.set('proposal', proposal);
  return url.href;
}
export function openResearchPage(paperIds = [], id = '', proposal = '') {
  // Open synchronously in the initiating click, with the site's existing session.
  window.open(researchPageLink(paperIds, id, proposal), '_blank', 'noopener');
}
