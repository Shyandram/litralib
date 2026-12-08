import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateAnnotations } from './public/annotation-model.mjs';
const MAX_BYTES = 2 * 1024 * 1024;
export const apiError = (status, message) =>
  Object.assign(new Error(message), { status });
export async function readJson(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || ''))
    throw apiError(415, 'Use application/json.');
  if (Number(request.headers['content-length']) > MAX_BYTES) {
    request.resume();
    throw apiError(413, 'Annotation request is too large.');
  }
  const body = await new Promise((resolve, reject) => {
    let size = 0,
      chunks = [],
      exceeded = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        exceeded = true;
        chunks = [];
      } else if (!exceeded) chunks.push(chunk);
    });
    request.on('end', () =>
      exceeded
        ? reject(apiError(413, 'Annotation request is too large.'))
        : resolve(Buffer.concat(chunks)),
    );
    request.on('error', () => reject(apiError(400, 'Request interrupted.')));
  });
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw apiError(400, 'Invalid JSON.');
  }
}
export function requireWorkspace(request) {
  const auth = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
    request.headers.authorization || '',
  );
  if (!auth) throw apiError(401, 'A sync key is required.');
  if (request.headers['sec-fetch-site'] === 'cross-site')
    throw apiError(403, 'Cross-site requests are not allowed.');
  if (request.headers.origin) {
    let origin;
    try {
      origin = new URL(request.headers.origin);
    } catch {
      throw apiError(403, 'Invalid origin.');
    }
    if (
      !['http:', 'https:'].includes(origin.protocol) ||
      origin.host !== request.headers.host
    )
      throw apiError(403, 'Cross-origin requests are not allowed.');
  } else if (!['GET', 'HEAD'].includes(request.method))
    throw apiError(403, 'An Origin header is required.');
  return crypto.createHash('sha256').update(auth[1]).digest('hex');
}
export function annotationApi({ dataDir, resolveWorkspace = requireWorkspace, clientKey = request => request.socket.remoteAddress || "unknown" }) {
  const queues = new Map(),
    rates = new Map();
  const respond = (response, status, value) => {
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization',
    });
    response.end(JSON.stringify(value));
  };
  async function read(filename) {
    try {
      return JSON.parse(await fs.readFile(filename, 'utf8'));
    } catch (failure) {
      if (failure.code === 'ENOENT') return { revision: 0, annotations: [] };
      throw failure;
    }
  }
  return async (request, response, pathname) => {
    const match = /^\/api\/annotations\/([a-f0-9]{64})$/.exec(pathname);
    if (!match) return false;
    try {
      if (!['GET', 'PUT'].includes(request.method))
        throw apiError(405, 'Use GET or PUT.');
      const workspace = resolveWorkspace(request);
      const folder = path.join(dataDir, workspace),
        filename = path.join(folder, `${match[1]}.json`);
      if (request.method === 'GET') {
        respond(response, 200, await read(filename));
        return true;
      }
      const address = clientKey(request),
        now = Date.now();
      for (const [key, value] of rates)
        if (now - value.since > 60_000) rates.delete(key);
      const rate = rates.get(address) || { since: now, count: 0 };
      rates.set(address, rate);
      if (++rate.count > 60 || rates.size > 1000)
        throw apiError(429, 'Too many updates. Retry in a minute.');
      const input = await readJson(request);
      if (
        !input ||
        Object.keys(input).sort().join(',') !== 'annotations,revision' ||
        !Number.isSafeInteger(input.revision) ||
        input.revision < 0
      )
        throw apiError(
          400,
          'Only a revision and annotations may be submitted.',
        );
      let annotations;
      try {
        annotations = validateAnnotations(input.annotations);
      } catch (failure) {
        throw apiError(400, failure.message);
      }
      const previous = queues.get(filename) || Promise.resolve();
      const write = previous
        .catch(() => {})
        .then(async () => {
          const stored = await read(filename);
          if (stored.revision !== input.revision) {
            respond(response, 409, { error: 'conflict', ...stored });
            return;
          }
          await fs.mkdir(folder, { recursive: true, mode: 0o700 });
          const record = { revision: stored.revision + 1, annotations };
          const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
          try {
            await fs.writeFile(temporary, JSON.stringify(record), {
              mode: 0o600,
              flag: 'wx',
            });
            await fs.rename(temporary, filename);
          } finally {
            await fs.rm(temporary, { force: true }).catch(() => {});
          }
          respond(response, 200, record);
        });
      queues.set(filename, write);
      try {
        await write;
      } finally {
        if (queues.get(filename) === write) queues.delete(filename);
      }
    } catch (failure) {
      respond(response, failure.status || 500, {
        error: failure.status
          ? failure.message
          : 'Annotation storage is unavailable.',
      });
    }
    return true;
  };
}
