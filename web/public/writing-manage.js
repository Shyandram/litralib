// Managing projects on the Writing page, the parts without a page: which view a project is in, the sort orders, the
// row wording, which actions a row (or a selection) offers, and the sentences that report a result. Writer decides
// whether an action is allowed; these only choose what to offer, using Overleaf's meanings (archive and trash are per
// person; rename and delete forever are the owner's; leave is for the others, from Trash).
export const LABELS = { rename: 'Rename', copy: 'Make a copy', download: 'Download', archive: 'Archive', unarchive: 'Unarchive', trash: 'Move to trash', untrash: 'Restore', delete: 'Delete forever', leave: 'Leave' };
const DONE = { rename: 'Renamed.', archive: 'Archived.', unarchive: 'Moved out of the archive.', trash: 'Moved to trash.', untrash: 'Restored.', delete: 'Deleted forever.', leave: 'You left the project.' };
const BULK = ['untrash', 'download', 'archive', 'unarchive', 'trash', 'delete', 'leave'];

const mine = (project) => project.access === 'owner';
const active = (project) => project.archived !== true && project.trashed !== true;
const VIEWS = {
  all: active,
  mine: (project) => active(project) && mine(project),
  shared: (project) => active(project) && !mine(project),
  archived: (project) => project.archived === true && project.trashed !== true,
  trash: (project) => project.trashed === true,
};
export const inView = (project, view) => (VIEWS[view] || VIEWS.all)(project);
export const counts = (projects) => Object.fromEntries(Object.keys(VIEWS).map((view) => [view, projects.filter(VIEWS[view]).length]));
// "Start from" a copy of one of your projects, and "add this paper": only projects in the main list.
export const copySources = (projects) => projects.filter((project) => active(project) && mine(project));
export const canAddPaper = (project) => active(project) && (project.access === 'owner' || project.access === 'edit');

export const ownerLabel = (project) => mine(project) ? 'You' : project.owner?.name || '';
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const time = (project) => Date.parse(project.lastUpdated) || 0;
const SORTS = {
  updated: (a, b) => time(b) - time(a) || byName(a, b),
  name: (a, b) => byName(a, b) || time(b) - time(a),
  // Yours first, then by the owner's name.
  owner: (a, b) => Number(!mine(a)) - Number(!mine(b)) || ownerLabel(a).localeCompare(ownerLabel(b), undefined, { sensitivity: 'base' }) || byName(a, b),
};
export const SORT_KEYS = Object.keys(SORTS);
export const sortProjects = (projects, key) => [...projects].sort(SORTS[key] || SORTS.updated);

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function relativeTime(value, now = Date.now()) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) return '';
  const ago = now - at;
  if (ago < MINUTE) return 'just now';
  if (ago < HOUR) return relative.format(-Math.floor(ago / MINUTE), 'minute');
  if (ago < DAY) return relative.format(-Math.floor(ago / HOUR), 'hour');
  if (ago < 7 * DAY) return relative.format(-Math.floor(ago / DAY), 'day');
  return new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
export function updatedLine(project, now = Date.now()) {
  const when = relativeTime(project.lastUpdated, now);
  if (!when) return '';
  return 'Updated ' + when + (project.lastUpdatedBy?.name ? ' by ' + project.lastUpdatedBy.name : '');
}

export function rowActions(project) {
  if (project.trashed === true) return ['untrash', 'download', mine(project) ? 'delete' : 'leave'];
  return [...(mine(project) ? ['rename'] : []), 'copy', 'download', project.archived === true ? 'unarchive' : 'archive', 'trash'];
}
// The actions every selected row offers (rename and copy are one project at a time).
export function bulkActions(projects) {
  if (!projects.length) return [];
  const offered = projects.map((project) => new Set(rowActions(project)));
  return BULK.filter((action) => offered.every((set) => set.has(action)));
}

export function bulkSummary(results) {
  const done = results.filter((result) => result.ok).length, failed = results.filter((result) => !result.ok).map((result) => result.name);
  return failed.length ? `${done} done, ${failed.length} could not be changed: ${failed.join(', ')}.` : `${done} done.`;
}
export const doneMessage = (action, name = '') => action === 'copy' ? (name ? `Copied as “${name}”.` : 'Copied.') : DONE[action] || 'Done.';

export function confirmText(action, projects) {
  const one = projects.length === 1 ? '“' + projects[0].name + '”' : projects.length + ' projects';
  if (action === 'delete') return { title: `Delete ${one} forever?`, body: (projects.length === 1 ? 'It is' : 'They are') + ' deleted for everyone ' + (projects.length === 1 ? 'it is' : 'they are') + ' shared with. An administrator can still restore ' + (projects.length === 1 ? 'it' : 'them') + ' for a while.', button: 'Delete forever' };
  return { title: `Leave ${one}?`, body: 'You will no longer be able to open ' + (projects.length === 1 ? 'it' : 'them') + '. The owner keeps ' + (projects.length === 1 ? 'it' : 'them') + '.', button: 'Leave' };
}
