import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { allowedOnlinePdfUrl } from '../public/online-sources.js';
import { pinnedPdfResponse, OnlinePdfError } from './online-pdf.mjs';

export const ANALYSIS_PDF_MAX_BYTES = 100 * 1024 * 1024;
// No full PDF Buffer or persistent cache. The caller must release the lease in
// finally, including on extraction failure/cancellation. Every redirect uses the
// same allowlist, public-DNS validation and pinned TLS socket as the viewer.
export async function downloadAnalysisPdf(raw, { signal = AbortSignal.timeout(120_000), responseImpl = pinnedPdfResponse, maxBytes = ANALYSIS_PDF_MAX_BYTES, temporaryRoot = os.tmpdir() } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 5 || maxBytes > ANALYSIS_PDF_MAX_BYTES) throw new Error('Invalid analysis PDF size limit.');
  let url = raw, directory;
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      signal.throwIfAborted();
      if (!allowedOnlinePdfUrl(url)) throw new OnlinePdfError('Unsupported analysis PDF destination or redirect.', 400, 'PDF_REDIRECT_BLOCKED');
      const response = await responseImpl(url, { signal });
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        const location = response.headers.location; response.destroy();
        if (!location) throw new OnlinePdfError('Invalid PDF redirect.');
        url = new URL(location, url).href; continue;
      }
      const type = String(response.headers['content-type'] || '').split(';')[0].toLowerCase();
      if (response.statusCode !== 200 || !['application/pdf', 'application/octet-stream'].includes(type)) { response.destroy(); throw new OnlinePdfError('The provider did not return a public paper PDF.'); }
      const tooLarge = () => new OnlinePdfError(`Analysis PDFs are limited to ${Math.ceil(maxBytes / 1024 / 1024)} MB.`, 413, 'ONLINE_PDF_TOO_LARGE');
      if (Number(response.headers['content-length']) > maxBytes) { response.destroy(); throw tooLarge(); }
      // Attach cancellation/error handling before asynchronous filesystem setup.
      response.on('error', () => {});
      const abort = () => response.destroy(new Error('PDF download cancelled.'));
      signal.addEventListener('abort', abort, { once: true });
      try {
        directory = await fs.mkdtemp(path.join(temporaryRoot, 'litralib-analysis-pdf-')); await fs.chmod(directory, 0o700);
        const filename = path.join(directory, 'paper.pdf'), hash = crypto.createHash('sha256');
        let size = 0, prefix = Buffer.alloc(0);
        const bound = new Transform({ transform(chunk, _encoding, callback) {
          size += chunk.length;
          if (size > maxBytes) return callback(tooLarge());
          if (prefix.length < 5) prefix = Buffer.concat([prefix, chunk.subarray(0, 5 - prefix.length)]);
          if (prefix.length === 5 && prefix.toString() !== '%PDF-') return callback(new OnlinePdfError('The provider response is not a PDF.', 502, 'INVALID_ONLINE_PDF'));
          hash.update(chunk); callback(null, chunk);
        } });
        await pipeline(response, bound, createWriteStream(filename, { flags: 'wx', mode: 0o600 }), { signal });
        if (prefix.toString() !== '%PDF-') throw new OnlinePdfError('The provider response is not a PDF.', 502, 'INVALID_ONLINE_PDF');
        signal.throwIfAborted();
        const leaseDirectory = directory; directory = undefined;
        return { filename, size, sha256: hash.digest('hex'), release: () => fs.rm(leaseDirectory, { recursive: true, force: true }) };
      } finally { signal.removeEventListener('abort', abort); response.destroy(); }
    }
    throw new OnlinePdfError('The PDF source returned too many redirects.');
  } finally { if (directory) await fs.rm(directory, { recursive: true, force: true }); }
}
