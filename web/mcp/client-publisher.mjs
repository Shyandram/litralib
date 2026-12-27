// Loaded only by MCP clients configured to use their own institutional network.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublisherAccess } from '../src/publisher-access.mjs';
import { publisherReference } from '../src/publisher-links.mjs';

const socket = process.env.LITRALIB_MCP_PUBLISHER_SOCKET;
const reader = new PublisherAccess({
  publisherSocket: socket,
  piSandboxCommand: process.env.PAPERLIB_PI_SANDBOX_COMMAND || fileURLToPath(new URL('../bin/pi-sandbox', import.meta.url)),
});

async function trustedSocket() {
  if (!path.isAbsolute(socket) || !process.getuid) return false;
  const [directory, file] = await Promise.all([fs.lstat(path.dirname(socket)), fs.lstat(socket)]);
  return directory.isDirectory() && file.isSocket() &&
    [directory, file].every(item => item.uid === process.getuid() && !(item.mode & 0o077));
}

// Only this library request carries the token. Never accept a supplied URL,
// user text, PDF, cookies or headers as tool parameters.
export async function readOnClient({ baseUrl, token, paperId, page }) {
  const endpoint = new URL(baseUrl + '/api/agent/v1/papers/' + paperId + '/publisher-target');
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)))) {
    return { error: 'Use an HTTPS library address or a loopback address for local publisher reading.' };
  }
  async function target() {
    const res = await fetch(endpoint, {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { error: 'LitraLib refused the publisher reference (HTTP ' + res.status + ').' };
    }
    const { data } = await res.json();
    const ref = data && publisherReference(data);
    if (!ref || ref.doi !== data.doi || ref.url !== data.url) return { error: 'Invalid publisher reference.' };
    return { ref, libKeyUrl: data.libKeyUrl, libraryUrl: data.libraryUrl };
  }
  const first = await target();
  if (first.error) return first;
  const { ref, libKeyUrl, libraryUrl } = first;
  if (!await trustedSocket().catch(() => false)) {
    return { error: 'Check the private publisher socket on this device. The library host did not request the article.' };
  }
  let document;
  try {
    document = await reader.read({ ...ref, id: paperId }, page);
  } catch (error) {
    if (!error.status) throw error;
    const { url, retryAfterSeconds } = error.details || {};
    return { error: JSON.stringify({ code: error.code, message: error.message, url, libKeyUrl, libraryUrl, retryAfterSeconds }) };
  }
  // Permissions and the saved DOI can change during a slow browser request.
  const last = await target();
  if (last.error) return last;
  if (last.ref.doi !== ref.doi || last.ref.url !== ref.url) return { error: 'The paper changed during reading. Try again.' };
  return { data: { ...document, via: 'client' } };
}
