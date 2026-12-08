// What to tell the author after a project was started with a research map's sections (see /api/writing/projects).
const many = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
export function outlineReport(outline) {
  if (!outline) return '';
  const parts = [];
  const file = outline.bibliography || '';
  const where = file || 'the project\'s bibliography';
  if (outline.failed) parts.push('The map\'s sections could not be added completely. The project was created; check its main file and the Argument panel.');
  else parts.push('Started with ' + many(outline.linked, 'point') + ' from the map' + (outline.papers ? ' and ' + many(outline.papers, 'paper') + ' in ' + where : '') + '.');
  if (outline.failed && outline.papers) parts.push(many(outline.papers, 'paper') + (outline.papers === 1 ? ' is' : ' are') + ' in ' + where + '.');
  if (outline.dropped) parts.push(many(outline.dropped, 'point') + ' did not fit and ' + (outline.dropped === 1 ? 'was' : 'were') + ' left out.');
  if (outline.papersFailed) parts.push(many(outline.papersFailed, 'paper') + ' could not be added; add them from the library.');
  if (outline.unloaded) parts.push(file ? 'The main file does not load ' + file + ' yet; add \\bibliography{' + file.replace(/\.bib$/, '') + '} where the reference list goes.' : 'The main file does not load that bibliography file yet; add a \\bibliography line where the reference list goes.');
  return parts.join(' ');
}
// Something the author should read before the editor opens.
export const outlineNeedsAttention = (outline) => Boolean(outline && (outline.failed || outline.dropped || outline.papersFailed || outline.unloaded));
