const object = value => value && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const text = (value, max) => typeof value === 'string' && value.length <= max;
const fail = () => { throw new Error('Invalid research watch or proposal backup.'); };

export function prepareResearchBackup(input, settings, { prune = false } = {}) {
  input ??= { watches: { version: 1, watches: [] }, proposals: { version: 1, sets: [] } };
  const owners = new Map((settings.researchWorkspaces || []).map(map => [map.id, map.ownerId]));
  if (input.watches?.version !== 1 || !Array.isArray(input.watches.watches) || input.proposals?.version !== 1 || !Array.isArray(input.proposals.sets)) fail();
  const watches = [], sets = [], seenWatches = new Set(), seenSets = new Set();
  for (const watch of input.watches.watches) {
    if (prune && owners.get(watch.workspaceId) !== watch.accountId) continue;
    if (!object(watch) || owners.get(watch.workspaceId) !== watch.accountId || seenWatches.has(watch.workspaceId)
      || !Number.isFinite(Date.parse(watch.since)) || !Array.isArray(watch.notified) || watch.notified.length > 2000 || watch.notified.some(id => !uuid(id))) fail();
    seenWatches.add(watch.workspaceId); watches.push(structuredClone(watch));
  }
  const counts = new Map();
  for (const set of input.proposals.sets) {
    if (prune && owners.get(set.workspaceId) !== set.accountId) continue;
    if (!object(set) || !uuid(set.id) || seenSets.has(set.id) || owners.get(set.workspaceId) !== set.accountId
      || !text(set.signature, 200) || !Number.isFinite(Date.parse(set.createdAt)) || !object(set.source)
      || !['agent', 'watch', 'pi-run', 'pi-design', 'pi-review'].includes(set.source.kind) || !text(set.source.name, 60) || !object(set.report)
      || !text(set.report.summary, 10000) || !Array.isArray(set.report.recommendations) || set.report.recommendations.length > 40
      || !['strengths', 'concerns', 'limitations'].every(key => Array.isArray(set.report[key])) || !object(set.items)) fail();
    const ids = new Set();
    for (const item of set.report.recommendations) {
      if (!object(item) || !text(item.id, 100) || ids.has(item.id) || !text(item.type, 80) || !text(item.reason, 10000)
        || !text(item.caveat, 10000) || !Array.isArray(item.nodeIds) || !Array.isArray(item.evidenceIds)
        || !['pending', 'accepted', 'dismissed'].includes(set.items[item.id])) fail();
      ids.add(item.id);
    }
    if (Object.keys(set.items).some(id => !ids.has(id))) fail();
    if (set.created !== undefined && (!object(set.created) || Object.entries(set.created).some(([key, id]) => !/^[a-z0-9-]{1,40}$/.test(key) || !uuid(id)))) fail();
    seenSets.add(set.id); counts.set(set.accountId, (counts.get(set.accountId) || 0) + 1);
    if (counts.get(set.accountId) > 20) fail();
    sets.push(structuredClone(set));
  }
  return { watches: { version: 1, watches }, proposals: { version: 1, sets } };
}
