import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireWorkspace, readJson, apiError } from './annotation-api.mjs';
import { retrieveResearchGraph } from '../web/src/research-graph.mjs';
import { markKind } from './public/annotation-model.mjs';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const positions = ['unresolved', 'supports', 'challenges', 'context'];
const digest = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const version = (annotation) =>
  digest([
    annotation.id,
    annotation.page,
    annotation.quote,
    annotation.updatedAt,
    markKind(annotation),
  ]);
function text(value, limit, required = false) {
  if (
    typeof value !== 'string' ||
    value.length > limit ||
    (required && !value.trim())
  )
    throw apiError(400, 'Invalid or oversized text.');
  return value.trim();
}
function fields(input, allowed) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))
  )
    throw apiError(400, 'Unsupported research field.');
}
function concepts(value = []) {
  if (!Array.isArray(value) || value.length > 8)
    throw apiError(400, 'Choose up to 8 concepts.');
  return [...new Set(value.map((item) => text(item, 100, true)))];
}
function citations(answer, findings) {
  for (const match of answer.matchAll(/\[E:([^\]]+)\]/g))
    if (!findings.some((item) => item.id === match[1]))
      throw apiError(400, 'The answer cites an unknown evidence record.');
}
export function researchApi({ dataDir, resolveWorkspace = requireWorkspace, clientKey = request => request.socket.remoteAddress || "unknown" }) {
  const queues = new Map(),
    rates = new Map();
  const send = (response, status, value) => {
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization',
    });
    response.end(JSON.stringify(value));
  };
  async function read(file, missing) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return missing;
      throw error;
    }
  }
  async function list(folder) {
    const names = await fs.readdir(folder).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(
      names
        .filter(
          (name) =>
            UUID.test(name.replace(/\.json$/, '')) && name.endsWith('.json'),
        )
        .map((name) => read(path.join(folder, name), null)),
    );
  }
  async function present(record, workspace) {
    const documents = new Map();
    for (const id of new Set(
      record.findings.map((item) => item.source.documentId),
    ))
      documents.set(
        id,
        await read(path.join(dataDir, workspace, id + '.json'), null),
      );
    return {
      ...record,
      findings: record.findings.map((item) => {
        const annotation = documents
          .get(item.source.documentId)
          ?.annotations.find((note) => note.id === item.source.annotationId);
        return {
          ...item,
          state: !annotation
            ? 'missing-source'
            : version(annotation) !== item.source.version
            ? 'outdated'
            : 'current',
        };
      }),
    };
  }
  async function write(file, record) {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + '.' + crypto.randomUUID() + '.tmp';
    try {
      await fs.writeFile(temporary, JSON.stringify(record), {
        mode: 0o600,
        flag: 'wx',
      });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  }
  async function serialize(workspace, operation) {
    const previous = queues.get(workspace) || Promise.resolve(),
      next = previous.catch(() => {}).then(operation);
    queues.set(workspace, next);
    try {
      return await next;
    } finally {
      if (queues.get(workspace) === next) queues.delete(workspace);
    }
  }
  async function get(folder, id) {
    if (!UUID.test(id)) throw apiError(404, 'Research question not found.');
    const record = await read(path.join(folder, id + '.json'), null);
    if (!record) throw apiError(404, 'Research question not found.');
    return record;
  }
  return async (request, response, pathname) => {
    if (!pathname.startsWith('/api/research/')) return false;
    try {
      const workspace = resolveWorkspace(request),
        folder = path.join(dataDir, workspace, 'research');
      const route =
        /^\/api\/research\/workspaces(?:\/([a-f0-9-]+)(?:\/(evidence|export))?)?$/.exec(
          pathname,
        );
      const query = pathname === '/api/research/retrieve';
      if (!route && !query) throw apiError(404, 'Research endpoint not found.');
      if (request.method === 'GET' && route) {
        if (!route[1]) {
          const records = await list(folder);
          send(response, 200, {
            workspaces: records
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map(({ id, question, revision, findings }) => ({
                id,
                question,
                revision,
                evidenceCount: findings.length,
              })),
          });
          return true;
        }
        const record = await present(await get(folder, route[1]), workspace);
        if (route[2] === 'export') {
          const lines = [
            `# ${record.question}`,
            '',
            record.answer || 'No working answer yet.',
            '',
            '## Next steps',
            '',
            record.nextSteps || 'No next steps recorded.',
            '',
            '## Evidence',
            '',
          ];
          for (const item of record.findings)
            lines.push(
              `### [E:${item.id}] ${item.source.title} · page ${item.source.page}`,
              '',
              `Assessment: ${item.position} · Source: ${item.state} · Mark: ${item.source.kind}`,
              '',
              `> ${item.source.quote.replaceAll('\n', '\n> ')}`,
              '',
              item.note || '',
              `Document SHA-256: ${item.source.documentId}`,
              `Annotation: ${item.source.annotationId}`,
              '',
            );
          response.writeHead(200, {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="research-${record.id}.md"`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          response.end(lines.join('\n'));
          return true;
        }
        if (route[2]) throw apiError(405, 'Unsupported method.');
        send(response, 200, record);
        return true;
      }
      if (!['POST', 'PATCH', 'DELETE'].includes(request.method))
        throw apiError(405, 'Unsupported method.');
      const now = Date.now(),
        address = clientKey(request);
      for (const [key, value] of rates)
        if (now - value.start > 60000) rates.delete(key);
      const rate = rates.get(address) || { start: now, count: 0 };
      rates.set(address, rate);
      if (++rate.count > 120 || rates.size > 1000)
        throw apiError(429, 'Too many research requests. Retry in a minute.');
      const input = await readJson(request);
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw apiError(400, 'Invalid research request.');
      if (query) {
        if (request.method !== 'POST') throw apiError(405, 'Use POST.');
        fields(input, ['workspaceId', 'question']);
        const record = await present(
            await get(folder, input.workspaceId),
            workspace,
          ),
          question =
            input.question === undefined
              ? record.question
              : text(input.question, 800, true);
        const current = record.findings.filter(
            (item) => item.state === 'current',
          ),
          groups = new Map();
        for (const item of current) {
          const group = groups.get(item.source.documentId) || [];
          group.push(item);
          groups.set(item.source.documentId, group);
        }
        const contexts = [...groups].map(([id, items]) => ({
          id,
          title: items[0].source.title,
          authors: '',
          year: '',
          status: 'current',
          fields: { highlights: items.map((item) => item.source.quote) },
          versions: {
            highlights: digest(items.map((item) => item.source.version)),
          },
          fieldSources: {
            highlights: items.map((item) => ({
              ...item.source,
              findingId: item.id,
              documentFingerprint: item.source.documentId,
            })),
          },
        }));
        const retrieval = retrieveResearchGraph(contexts, question, {
          keywordsFor: (id) => [
            ...new Set(groups.get(id).flatMap((item) => item.concepts)),
          ],
          limit: 18,
          hops: 2,
        });
        send(response, 200, {
          ...retrieval,
          meta: {
            ...retrieval.meta,
            currentInsights: 0,
            source: 'selected-annotations',
            excluded: record.findings.length - current.length,
          },
          workspaceId: record.id,
          revision: record.revision,
        });
        return true;
      }
      const result = await serialize(workspace, async () => {
        if (!route[1]) {
          if (request.method !== 'POST') throw apiError(405, 'Use POST.');
          fields(input, ['question']);
          const question = text(input.question, 800, true);
          if ((await list(folder)).length >= 30)
            throw apiError(409, 'The 30-question limit has been reached.');
          const record = {
            id: crypto.randomUUID(),
            question,
            revision: 1,
            findings: [],
            answer: '',
            nextSteps: '',
            createdAt: now,
            updatedAt: now,
          };
          await write(path.join(folder, record.id + '.json'), record);
          return { status: 201, record };
        }
        const record = await get(folder, route[1]);
        if (input.revision !== record.revision)
          throw apiError(
            409,
            'This research question changed. Reload it before saving.',
          );
        if (route[2] === 'evidence') {
          if (request.method !== 'POST') throw apiError(405, 'Use POST.');
          fields(input, [
            'revision',
            'documentId',
            'annotationId',
            'annotationUpdatedAt',
            'title',
            'concepts',
          ]);
          if (!HASH.test(input.documentId) || !UUID.test(input.annotationId))
            throw apiError(400, 'Choose a saved PDF annotation.');
          const document = await read(
              path.join(dataDir, workspace, input.documentId + '.json'),
              null,
            ),
            annotation = document?.annotations.find(
              (item) => item.id === input.annotationId,
            );
          if (
            annotation &&
            input.annotationUpdatedAt !==
              (annotation.updatedAt || annotation.createdAt)
          )
            throw apiError(
              409,
              'The selected annotation changed. Refresh it before capture.',
            );
          if (
            !annotation?.quote ||
            !['highlight', 'underline', 'strikeout'].includes(
              markKind(annotation),
            )
          )
            throw apiError(
              404,
              'Sync an original-paper text mark before capturing it.',
            );
          if (
            record.findings.length >= 80 ||
            new Set([
              ...record.findings.map((item) => item.source.documentId),
              input.documentId,
            ]).size > 12
          )
            throw apiError(
              409,
              'Use at most 80 evidence passages from 12 papers.',
            );
          const sourceVersion = version(annotation);
          if (
            record.findings.some(
              (item) =>
                item.source.documentId === input.documentId &&
                item.source.annotationId === annotation.id &&
                item.source.version === sourceVersion,
            )
          )
            throw apiError(409, 'This passage is already captured.');
          record.findings.push({
            id: crypto.randomUUID(),
            position: 'unresolved',
            note: '',
            concepts: concepts(input.concepts),
            source: {
              documentId: input.documentId,
              annotationId: annotation.id,
              version: sourceVersion,
              title: text(input.title, 300, true),
              quote: annotation.quote,
              page: annotation.page,
              kind: markKind(annotation),
              color: annotation.color,
            },
          });
        } else if (!route[2] && request.method === 'PATCH') {
          fields(input, [
            'revision',
            'question',
            'answer',
            'nextSteps',
            'assessments',
            'removeIds',
          ]);
          if (input.question !== undefined)
            record.question = text(input.question, 800, true);
          if (input.answer !== undefined)
            record.answer = text(input.answer, 8000);
          if (input.nextSteps !== undefined)
            record.nextSteps = text(input.nextSteps, 4000);
          if (input.assessments !== undefined) {
            if (
              !Array.isArray(input.assessments) ||
              input.assessments.length > 80
            )
              throw apiError(400, 'Invalid assessments.');
            for (const update of input.assessments) {
              fields(update, ['id', 'position', 'note', 'concepts']);
              const finding = record.findings.find(
                (item) => item.id === update.id,
              );
              if (!finding || !positions.includes(update.position))
                throw apiError(400, 'Unknown evidence or assessment.');
              finding.position = update.position;
              finding.note = text(update.note || '', 2000);
              if (update.concepts !== undefined)
                finding.concepts = concepts(update.concepts);
            }
          }
          if (input.removeIds !== undefined) {
            if (
              !Array.isArray(input.removeIds) ||
              input.removeIds.some(
                (id) => !record.findings.some((item) => item.id === id),
              )
            )
              throw apiError(400, 'Unknown evidence ID.');
            record.findings = record.findings.filter(
              (item) => !input.removeIds.includes(item.id),
            );
          }
          citations(record.answer, record.findings);
        } else if (!route[2] && request.method === 'DELETE') {
          fields(input, ['revision']);
          await fs.rm(path.join(folder, record.id + '.json'));
          return { status: 200, record: { deleted: true } };
        } else throw apiError(405, 'Unsupported method.');
        record.revision++;
        record.updatedAt = now;
        await write(path.join(folder, record.id + '.json'), record);
        return { status: 200, record };
      });
      send(
        response,
        result.status,
        result.record.deleted
          ? result.record
          : await present(result.record, workspace),
      );
    } catch (error) {
      send(response, error.status || 500, {
        error: error.status
          ? error.message
          : 'Research storage is unavailable.',
      });
    }
    return true;
  };
}
