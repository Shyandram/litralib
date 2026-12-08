// Weekly papers: the search range. Editor Pro and Admin set the topics; each topic is an arXiv category list
// plus phrases to include and exclude, and the sub-tasks Terra may file its papers under. Kept in the settings
// store, so a full backup carries it.
import { validateWeeklySources, WEEKLY_SOURCE_LIMIT } from './weekly-feeds.mjs';

const fail = (message) => Object.assign(new Error(message), { status: 400, code: 'INVALID_WEEKLY_TOPICS' });

export const WEEKLY_LIMITS = { topics: 6, categories: 6, include: 20, exclude: 20, subtasks: 12, sources: WEEKLY_SOURCE_LIMIT };
const CATEGORY = /^[a-z]+(?:-[a-z]+)?(?:\.[A-Za-z]{2,10})?$/;

export const DEFAULT_WEEKLY_TOPICS = [
  {
    id: 'restoration', name: 'Restoration', categories: ['cs.CV', 'eess.IV'],
    include: ['image restoration', 'video restoration', 'all-in-one restoration', 'denoising', 'deblurring', 'super-resolution', 'deraining', 'dehazing', 'desnowing', 'inpainting', 'artifact removal', 'face restoration'],
    exclude: [],
    subtasks: ['Super-resolution', 'Denoising', 'Deblurring', 'Rain, haze and snow', 'Inpainting', 'All-in-one restoration', 'Face restoration', 'Video restoration', 'Compression artifacts'],
  },
  {
    id: 'enhancement', name: 'Enhancement', categories: ['cs.CV', 'eess.IV'],
    include: ['low-light', 'image enhancement', 'video enhancement', 'exposure correction', 'HDR', 'underwater image', 'tone mapping', 'color correction', 'backlit', 'image retouching'],
    exclude: [],
    subtasks: ['Low-light', 'Exposure and HDR', 'Underwater', 'Color and tone', 'Video enhancement'],
  },
  {
    id: 'generation', name: 'Generation', categories: ['cs.CV', 'eess.IV'],
    include: ['image generation', 'video generation', 'text-to-image', 'text-to-video', 'image editing', 'diffusion model', 'image synthesis', 'generative model'],
    exclude: [],
    subtasks: ['Text-to-image', 'Video generation', 'Image editing', 'Control and personalization', 'Fast sampling', 'Evaluation and safety'],
  },
];

const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
// Phrases go into an arXiv query inside quotes: keep letters, digits, spaces and a few joiners only.
const phrase = (value) => String(value ?? '').replace(/[^\p{L}\p{N} +\-/.]/gu, ' ').replace(/\s+/g, ' ').trim();
function list(value, { max, clean, min = 0, label, length = 60 }) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,]/) : [];
  const seen = new Set(), result = [];
  for (const raw of items) {
    const item = clean(raw);
    if (!item) continue;
    if (item.length < 2 || item.length > length) throw fail(`Each ${label} needs 2–${length} characters.`);
    if (seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    result.push(item);
  }
  if (result.length < min || result.length > max) throw fail(min ? `Give 1–${max} ${label}s for each topic.` : `Give at most ${max} ${label}s for each topic.`);
  return result;
}

// Checks topics sent by an editor; throws a 400 the settings form can show.
export function validateWeeklyTopics(input) {
  if (!Array.isArray(input) || !input.length || input.length > WEEKLY_LIMITS.topics) throw fail(`Keep 1–${WEEKLY_LIMITS.topics} topics.`);
  const ids = new Set();
  return input.map((topic) => {
    const name = String(topic?.name ?? '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 40) throw fail('Each topic needs a name of 2–40 characters.');
    const id = slug(name);
    if (!id || ids.has(id)) throw fail('Give each topic a different name.');
    ids.add(id);
    const categories = list(topic.categories, { max: WEEKLY_LIMITS.categories, min: 1, label: 'arXiv category', length: 20, clean: (value) => String(value ?? '').trim() });
    if (categories.some((category) => !CATEGORY.test(category))) throw fail('Use arXiv category codes such as cs.CV or eess.IV.');
    return {
      id, name, categories,
      include: list(topic.include, { max: WEEKLY_LIMITS.include, min: 1, label: 'search phrase', clean: phrase }),
      exclude: list(topic.exclude, { max: WEEKLY_LIMITS.exclude, label: 'excluded phrase', clean: phrase }),
      subtasks: list(topic.subtasks, { max: WEEKLY_LIMITS.subtasks, label: 'sub-task', length: 40, clean: (value) => String(value ?? '').replace(/\s+/g, ' ').trim() }),
    };
  });
}

// Stored settings: anything unreadable falls back to the defaults.
export function normalizeWeeklySettings(input) {
  let sources = [];
  try { sources = validateWeeklySources(input?.sources ?? []); } catch { /* Older settings have no feeds. */ }
  try {
    const topics = validateWeeklyTopics(input?.topics);
    return { topics, sources, updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt.slice(0, 40) : '', updatedBy: typeof input.updatedBy === 'string' ? input.updatedBy.slice(0, 80) : '' };
  } catch {
    return { topics: structuredClone(DEFAULT_WEEKLY_TOPICS), sources, updatedAt: '', updatedBy: '' };
  }
}

// The arXiv search for one topic: its categories, any include phrase in the title or abstract, no exclude phrase.
export function arxivTopicQuery(topic) {
  const any = (terms) => terms.map((term) => `ti:"${term}" OR abs:"${term}"`).join(' OR ');
  const categories = topic.categories.map((category) => `cat:${category}`).join(' OR ');
  return `(${categories}) AND (${any(topic.include)})${topic.exclude.length ? ` ANDNOT (${any(topic.exclude)})` : ''}`;
}
