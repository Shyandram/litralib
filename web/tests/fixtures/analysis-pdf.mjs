import { Readable } from 'node:stream';
import { downloadAnalysisPdf } from '../../src/analysis-pdf.mjs';

// Exercise the real streaming/private-file path without contacting a provider.
export const fixtureAnalysisDownload = read => async (url, options) => downloadAnalysisPdf(url, {
  ...options,
  responseImpl: async () => Object.assign(Readable.from([await read()]), { statusCode: 200, headers: { 'content-type': 'application/pdf' } }),
});
