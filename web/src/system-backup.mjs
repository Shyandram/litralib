import { prepareResearchBackup } from './research-backup.mjs';
import crypto from "node:crypto";
import { collectAttachments, prepareAttachments, readPreviousAttachments, replaceAttachments } from './backup-attachments.mjs';
import { prepareWeeklyBackup, restoreWeekly, snapshotWeekly } from './weekly-backup.mjs';
import { prepareMagazineBackup, restoreMagazine, snapshotMagazine } from './magazine-backup.mjs';

export const SYSTEM_BACKUP_FORMAT = "paperlib-private-web/full-backup";
export const SYSTEM_BACKUP_VERSION = 2;

function digest(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function backupSummary(payload) {
  return {
    papers: payload.library.papers.length,
    accounts: payload.settings.accounts.length + 1,
    publicTags: payload.library.folders.length,
    privateTags: Object.values(payload.library.privateTagNames).reduce((count, tags) => count + tags.length, 0),
    codexSessions: Object.keys(payload.codexSessions.sessions).length,
  };
}

export async function createSystemBackup({ store, settingsStore, paperAssistant, watches, proposals, accountReader, tagPreferences, readingPreferences, paperVariants, weekly, magazine, projects, venueCatalog }, { includePdfFiles = false } = {}) {
  await store.mutationQueue;
  await store.annotationQueue;
  await Promise.all([store.communityQueue, store.writeQueue, settingsStore.writeQueue, paperAssistant.writeQueue ?? Promise.resolve(), watches?.queue, proposals?.queue, accountReader?.queue, tagPreferences?.queue, readingPreferences?.queue, paperVariants?.queue, projects?.queue, venueCatalog?.queue]);
  const payload = {
    library: store.snapshot(),
    settings: settingsStore.snapshot(),
    codexSessions: paperAssistant.snapshot(),
    researchState: prepareResearchBackup({ watches: watches?.snapshot() ?? { version: 1, watches: [] }, proposals: proposals?.snapshot() ?? { version: 1, sets: [] } }, settingsStore.data, { prune: true }),
    accountReader: accountReader ? await accountReader.snapshot() : { version: 1, accounts: {} },
    tagPreferences: tagPreferences ? tagPreferences.snapshot() : { version: 1, accounts: {} },
    readingPreferences: readingPreferences ? readingPreferences.snapshot() : { version: 1, accounts: {} },
    paperVariants: paperVariants ? paperVariants.snapshot() : { version: 1, papers: {} },
  };
  delete payload.library.pendingFileDeletes;
  if (weekly) payload.weekly = await snapshotWeekly(weekly.dir);
  if (magazine) payload.magazine = await snapshotMagazine(magazine, { includeFigures: includePdfFiles });
  if (projects) {
    const ownerIds = new Set(['admin', ...payload.settings.accounts.map(account => account.id)]);
    const snapshot = projects.snapshot();
    payload.projects = { ...snapshot, projects: snapshot.projects.filter(project => ownerIds.has(project.ownerId)),
      agentDrafts: (snapshot.agentDrafts ?? []).filter(draft => ownerIds.has(draft.accountId)) };
  }
  if (includePdfFiles) payload.attachments = await collectAttachments(store, payload);
  if (venueCatalog) payload.venueCatalog = venueCatalog.snapshot();
  return {
    format: SYSTEM_BACKUP_FORMAT,
    version: SYSTEM_BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    includesPdfFiles: includePdfFiles,
    manifest: {
      included: Object.keys(payload),
      excluded: [...(includePdfFiles ? ['browser-local files'] : ['PDF files and browser-local files', ...(magazine ? ['magazine figures'] : [])]), 'agent tokens and activity', 'AI connection credentials and Pi login'],
    },
    payload,
    checksum: { algorithm: "sha256", value: digest(payload) },
    summary: backupSummary(payload),
  };
}

export function prepareSystemRestore(backup, { store, settingsStore, paperAssistant, accountReader, tagPreferences, readingPreferences, paperVariants, projects, venueCatalog }) {
  if (!backup || typeof backup !== "object" || Array.isArray(backup)) throw new Error("Backup must be a JSON object.");
  if (backup.format !== SYSTEM_BACKUP_FORMAT || ![1, SYSTEM_BACKUP_VERSION].includes(backup.version)) throw new Error("This is not a supported Paperlib full backup.");
  if (typeof backup.includesPdfFiles !== "boolean") throw new Error("Backup attachment mode is invalid.");
  if (!backup.payload || typeof backup.payload !== "object" || Array.isArray(backup.payload)) throw new Error("Backup payload is missing.");
  if (backup.checksum?.algorithm !== "sha256" || backup.checksum.value !== digest(backup.payload)) throw new Error("Backup checksum does not match. The file may be incomplete or modified.");
  const settings = settingsStore.prepareRestore(backup.payload.settings, { rotateSessions: true });
  if (backup.version === 2 && (!backup.payload.researchState || !backup.payload.accountReader)) throw new Error('Backup is missing research or reader state.');
  const library = store.prepareRestore(backup.payload.library);
  const codexSessions = paperAssistant.prepareRestore(backup.payload.codexSessions);
  delete library.pendingFileDeletes;
  return {
    library, settings,
    weekly: prepareWeeklyBackup(backup.payload.weekly),
    // Older backups have no magazine: the issues here stay. A backup without files keeps the figures already here.
    magazine: prepareMagazineBackup(backup.payload.magazine, ['admin', ...settings.accounts.map(account => account.id)]),
    venueCatalog: backup.payload.venueCatalog === undefined ? undefined : venueCatalog?.prepareRestore(backup.payload.venueCatalog),
    projects: backup.payload.projects === undefined ? undefined
      : projects?.prepareRestore(backup.payload.projects, ['admin', ...settings.accounts.map(account => account.id)]),
    attachments: backup.includesPdfFiles ? prepareAttachments(backup.payload.attachments, { library, codexSessions }) : new Map(),
    codexSessions,
    researchState: prepareResearchBackup(backup.payload.researchState, settings),
    accountReader: accountReader?.prepareRestore(backup.payload.accountReader, ['admin', ...settings.accounts.map(account => account.id)]),
    // Older backups have no tag colours: restoring one clears them.
    tagPreferences: tagPreferences?.prepareRestore(backup.payload.tagPreferences ?? { version: 1, accounts: {} }, ['admin', ...settings.accounts.map(account => account.id)]),
    // Older backups have no reading preferences: restoring one clears them.
    readingPreferences: readingPreferences?.prepareRestore(backup.payload.readingPreferences, ['admin', ...settings.accounts.map(account => account.id)]),
    // Older backups have no paper variants: restoring one clears them. Variants of papers not in the backup are dropped.
    paperVariants: paperVariants?.prepareRestore(backup.payload.paperVariants, library.papers.map(paper => paper.id)),
  };
}

export async function restoreSystemBackup(backup, dependencies, prepared = prepareSystemRestore(backup, dependencies)) {
  const { store, settingsStore, paperAssistant, watches, proposals, accountReader, tagPreferences, readingPreferences, paperVariants, weekly, magazine, projects, venueCatalog } = dependencies;
  const previous = {
    library: store.snapshot(),
    settings: settingsStore.snapshot(),
    codexSessions: paperAssistant.snapshot(),
    watches: watches?.snapshot(), proposals: proposals?.snapshot(),
    accountReader: accountReader ? await accountReader.snapshot() : null,
    tagPreferences: tagPreferences ? tagPreferences.snapshot() : null,
    readingPreferences: readingPreferences ? readingPreferences.snapshot() : null,
    paperVariants: paperVariants ? paperVariants.snapshot() : null,
    weekly: weekly && prepared.weekly ? await snapshotWeekly(weekly.dir) : undefined,
    magazine: magazine && prepared.magazine ? await snapshotMagazine(magazine, { includeFigures: true }) : undefined,
    projects: projects?.snapshot(),
    venueCatalog: venueCatalog?.snapshot(),
    attachments: await readPreviousAttachments(store.pdfDir, prepared.attachments),
  };
  const applyWeekly = async snapshot => {
    await restoreWeekly(weekly.dir, snapshot);
    weekly.cache.clear();
    await weekly.initialize();
  };
  try {
    await replaceAttachments(store.pdfDir, prepared.attachments);
    await store.replaceSnapshot(prepared.library);
    await settingsStore.replaceSnapshot(prepared.settings);
    await paperAssistant.replaceSnapshot(prepared.codexSessions);
    if (watches) await watches.replaceSnapshot(prepared.researchState.watches);
    if (proposals) await proposals.replaceSnapshot(prepared.researchState.proposals);
    if (accountReader) await accountReader.replaceSnapshot(prepared.accountReader);
    if (tagPreferences) await tagPreferences.replaceSnapshot(prepared.tagPreferences);
    if (readingPreferences) await readingPreferences.replaceSnapshot(prepared.readingPreferences);
    if (paperVariants) await paperVariants.replaceSnapshot(prepared.paperVariants);
    if (projects && prepared.projects) await projects.replaceSnapshot(prepared.projects);
    if (venueCatalog && prepared.venueCatalog) await venueCatalog.replaceSnapshot(prepared.venueCatalog);
    if (previous.magazine) await restoreMagazine(magazine, prepared.magazine);
    if (previous.weekly) await applyWeekly(prepared.weekly);
  } catch (error) {
    const rolledBack = await Promise.allSettled([
      store.replaceSnapshot(previous.library),
      replaceAttachments(store.pdfDir, previous.attachments),
      ...(previous.weekly ? [applyWeekly(previous.weekly)] : []),
      ...(previous.magazine ? [restoreMagazine(magazine, previous.magazine)] : []),
      ...(projects && prepared.projects ? [projects.replaceSnapshot(previous.projects)] : []),
      ...(venueCatalog && prepared.venueCatalog ? [venueCatalog.replaceSnapshot(previous.venueCatalog)] : []),
      settingsStore.replaceSnapshot(previous.settings),
      paperAssistant.replaceSnapshot(previous.codexSessions),
      ...(watches ? [watches.replaceSnapshot(previous.watches)] : []),
      ...(proposals ? [proposals.replaceSnapshot(previous.proposals)] : []),
      ...(accountReader ? [accountReader.replaceSnapshot(previous.accountReader)] : []),
      ...(tagPreferences ? [tagPreferences.replaceSnapshot(previous.tagPreferences)] : []),
      ...(readingPreferences ? [readingPreferences.replaceSnapshot(previous.readingPreferences)] : []),
      ...(paperVariants ? [paperVariants.replaceSnapshot(previous.paperVariants)] : []),
    ]);
    const failures = rolledBack.filter(result => result.status === 'rejected').map(result => result.reason);
    if (failures.length) throw Object.assign(
      new AggregateError(failures, 'Restore rollback is incomplete. Recovery is required.', { cause: error }),
      { recoveryRequired: true },
    );
    throw error;
  }
  return backupSummary(prepared);
}
