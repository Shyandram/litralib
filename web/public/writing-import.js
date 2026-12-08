// Import from Overleaf on the Writing page, the parts without a page: reading what the person pasted (an Overleaf
// project address, or the whole `git clone ...` line from Overleaf's Git menu) and the plain words for files Writer
// could not bring in. The line is read, never run: only `git clone`, options that take no value, -b/--branch <name>,
// the address and an optional folder name are recognised. The library server reads it again with this same function,
// and Writer checks the address once more.
const ADDRESSES = [
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?git\.overleaf\.com\/([a-f0-9]{24})\/?$/i,
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?www\.overleaf\.com\/project\/([a-f0-9]{24})\/?$/i,
];
// git clone options that take no value; anything else starting with '-' (including --, -c, --depth, --upload-pack=) is refused.
const FLAGS = new Set(['-q', '--quiet', '-v', '--verbose', '--progress', '--single-branch', '--no-single-branch', '--no-tags']);
// Characters a shell would act on, outside quotes.
const SHELL = /[;&|$`<>\\(){}[\]*?!#~"']/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export const NAME_MAX = 150;

// The same branch rule as Writer's.
export function goodBranch(name) {
  return typeof name === 'string' && BRANCH.test(name) && !name.includes('..') && !name.includes('//') && !name.includes('@{') && !name.endsWith('/') && !name.endsWith('.lock') && !name.endsWith('.');
}

const address = (text) => {
  for (const form of ADDRESSES) { const match = form.exec(text); if (match) return 'https://git.overleaf.com/' + match[1].toLowerCase(); }
  return null;
};

// Words separated by spaces or tabs; a quoted word ('...' or "...") is taken as it is and must stand alone.
function words(text) {
  const out = [];
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === ' ' || char === '\t') { at++; continue; }
    if (char === '"' || char === "'") {
      const end = text.indexOf(char, at + 1);
      if (end < 0) return null;
      const after = text[end + 1];
      if (after !== undefined && after !== ' ' && after !== '\t') return null;
      out.push({ value: text.slice(at + 1, end), quoted: true });
      at = end + 1;
      continue;
    }
    let end = at;
    while (end < text.length && text[end] !== ' ' && text[end] !== '\t') end++;
    const value = text.slice(at, end);
    if (SHELL.test(value)) return null;
    out.push({ value, quoted: false });
    at = end;
  }
  return out;
}

// -> { remote: 'https://git.overleaf.com/<id>', name, branch } ('' when absent) or null when the text is not an Overleaf
// address or Overleaf's git clone line.
export function readCloneLine(text) {
  if (typeof text !== 'string') return null;
  text = text.trim();
  if (!text || text.length > 2048 || /[\x00-\x08\x0a-\x1f\x7f]/.test(text)) return null;
  const list = words(text);
  if (!list || !list.length) return null;
  if (list.length === 1) { const remote = address(list[0].value); return remote ? { remote, name: '', branch: '' } : null; }
  if (list[0].quoted || list[0].value !== 'git' || !list[1] || list[1].quoted || list[1].value !== 'clone') return null;
  let at = 2, branch = null;
  while (at < list.length && !list[at].quoted && list[at].value.startsWith('-')) {
    const flag = list[at].value;
    if (FLAGS.has(flag)) { at++; continue; }
    let value;
    if (flag === '-b' || flag === '--branch') { value = list[at + 1]?.value; at += 2; }
    else if (flag.startsWith('--branch=')) { value = flag.slice('--branch='.length); at++; }
    else return null;
    if (branch !== null || !goodBranch(value)) return null;
    branch = value;
  }
  const remote = at < list.length ? address(list[at].value) : null;
  if (!remote) return null;
  const rest = list.slice(at + 1);
  if (rest.length > 1) return null;
  let name = '';
  if (rest.length) {
    if (!rest[0].quoted && rest[0].value.startsWith('-')) return null;
    name = rest[0].value.trim().slice(0, NAME_MAX).trim();
  }
  return { remote, name, branch: branch ?? '' };
}

// Why Writer left a file out, in plain words (Writer's own wording).
const REASONS = {
  link: 'a symbolic link',
  submodule: 'a submodule',
  'too large': 'too large for Writer',
  'too many files': 'over the 2000-file limit',
  name: 'a name Writer cannot use',
  'not written': 'Writer could not save it',
};
export const SKIP_REASONS = Object.keys(REASONS);
export const reasonText = (reason) => Object.hasOwn(REASONS, reason) ? REASONS[reason] : 'not supported in Writer';
// One line per file, then "...and N more" when Writer listed only the first ones.
export function skippedLines(skipped, more) {
  const lines = (Array.isArray(skipped) ? skipped : []).map((item) => `${item?.path ?? ''} (${reasonText(item?.reason)})`);
  return Number.isSafeInteger(more) && more > 0 ? [...lines, `...and ${more} more`] : lines;
}
