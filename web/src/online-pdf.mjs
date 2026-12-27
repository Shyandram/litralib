import { allowedOnlinePdfUrl, onlinePdfByteLimit, onlinePdfTimeoutMs } from '../public/online-sources.js';
import { downloadAnalysisPdf } from './analysis-pdf.mjs';
import { isPublicAddress, requestPublicHttps } from './public-https.mjs';

export const ONLINE_PDF_MAX_BYTES = 100 * 1024 * 1024;
export class OnlinePdfError extends Error {
  constructor(message, status = 502, code = 'ONLINE_PDF_UNAVAILABLE') { super(message); this.status = status; this.code = code; }
}
export function pdfAccessDenied() {
  const error = new OnlinePdfError('The source denied access from the library server. Choose Open original to use your browser’s network and sign-in.', 403, 'ONLINE_PDF_ACCESS_DENIED');
  error.reason = 'access-denied';
  return error;
}
// Keep the viewer and background indexer consistent. Never forward provider
// error pages or ask the user to retry an explicit refusal on the server.
export function requirePublicPdf(response) {
  const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (response.statusCode === 200 && ['application/pdf', 'application/octet-stream'].includes(type)) return;
  response.destroy();
  if ([401, 403, 418].includes(response.statusCode)) throw pdfAccessDenied();
  throw new OnlinePdfError('The provider did not return a public PDF. Try the original link in your browser.');
}
export { isPublicAddress as isPublicPdfAddress };
export async function pinnedPdfResponse(raw, { signal, resolver, requestImpl } = {}) {
  if (!allowedOnlinePdfUrl(raw)) throw new OnlinePdfError('This PDF destination is not supported.',400,'UNSUPPORTED_PDF_SOURCE');
  const url = new URL(raw);
  try {
    return await requestPublicHttps(url, {
      signal, resolver, requestImpl,
      headers: { Accept: 'application/pdf, application/octet-stream;q=0.8', 'User-Agent': 'LitraLib/0.21.0 (public PDF reader)' },
    });
  } catch (error) {
    if (error.code === 'PUBLIC_DNS_FAILED') throw new OnlinePdfError('The public PDF source could not be resolved or timed out.');
    if (error.code === 'PUBLIC_ADDRESS_BLOCKED') throw new OnlinePdfError('The PDF source did not resolve to a public address.', 502, 'PDF_ADDRESS_BLOCKED');
    throw error;
  }
}
export async function fetchPublicPdf(raw, { signal = AbortSignal.timeout(onlinePdfTimeoutMs(raw)), responseImpl = pinnedPdfResponse, maxBytes = onlinePdfByteLimit(raw) } = {}) {
  let url = raw;
  for (let redirects=0;redirects<=3;redirects++) {
    if (!allowedOnlinePdfUrl(url)) throw new OnlinePdfError('The source redirected outside the supported public PDF providers.',502,'PDF_REDIRECT_BLOCKED');
    const response = await responseImpl(url,{signal});
    if ([301,302,303,307,308].includes(response.statusCode)) {
      const location=response.headers.location;response.destroy();
      if (!location) throw new OnlinePdfError('The PDF source returned an invalid redirect.');
      try { url=new URL(location,url).href; } catch { throw new OnlinePdfError('The PDF source returned an invalid redirect.'); }
      continue;
    }
    requirePublicPdf(response);
    if (Number(response.headers['content-length'])>maxBytes) { response.destroy();throw new OnlinePdfError(`This online PDF is limited to ${Math.ceil(maxBytes / 1024 / 1024)} MB. Open the external paper link instead.`,413,'ONLINE_PDF_TOO_LARGE'); }
    const chunks=[];let size=0;
    try { for await(const chunk of response){size+=chunk.length;if(size>maxBytes){response.destroy();throw new OnlinePdfError(`This online PDF is limited to ${Math.ceil(maxBytes / 1024 / 1024)} MB.`,413,'ONLINE_PDF_TOO_LARGE');}chunks.push(Buffer.from(chunk));} }
    catch(error){throw error instanceof OnlinePdfError ? error : new OnlinePdfError('The PDF transfer was interrupted or timed out. Please retry.');}
    const bytes=Buffer.concat(chunks);
    if(bytes.subarray(0,5).toString()!=='%PDF-')throw new OnlinePdfError('The provider response is not a PDF. Use the external paper link instead.',502,'INVALID_ONLINE_PDF');
    return bytes;
  }
  throw new OnlinePdfError('The PDF source returned too many redirects.');
}
export class OnlinePdfReader {
  // The cache holds at least one largest PDF, so the viewer's byte-range requests never refetch it.
  constructor({fetchPdf=fetchPublicPdf,downloadAnalysis=downloadAnalysisPdf,clock=Date.now,maxCacheBytes=256*1024*1024}={}){this.fetchPdf=fetchPdf;this.downloadAnalysis=downloadAnalysis;this.clock=clock;this.maxCacheBytes=maxCacheBytes;this.cache=new Map();this.pending=new Map();this.attempts=new Map();this.totalBytes=0;this.abort=new AbortController();this.analysisBusy=false;}
  async acquireAnalysisPdf(source, accountId, signal) {
    if(this.abort.signal.aborted)throw new OnlinePdfError('The online reader is shutting down.');
    if(!allowedOnlinePdfUrl(source.url))throw new OnlinePdfError('Unsupported PDF source.',400,'UNSUPPORTED_PDF_SOURCE');
    if(this.analysisBusy)throw new OnlinePdfError('Paper PDF analysis is busy. Please retry shortly.',429,'ONLINE_PDF_BUSY');
    this.prune();
    const attempts=this.attempts.get(accountId)||[];
    if(attempts.length>=6)throw new OnlinePdfError('Too many paper reading requests. Please wait a minute.',429,'ONLINE_PDF_RATE_LIMIT');
    attempts.push(this.clock());this.attempts.set(accountId,attempts);this.analysisBusy=true;
    try {
      const lease=await this.downloadAnalysis(source.url,{signal:AbortSignal.any([this.abort.signal,...(signal?[signal]:[]),AbortSignal.timeout(120_000)])});
      let released=false;
      return {...lease,release:async()=>{if(released)return;released=true;try{await lease.release();}finally{this.analysisBusy=false;}}};
    } catch(error){this.analysisBusy=false;throw error;}
  }
  close(){this.abort.abort();this.cache.clear();this.attempts.clear();this.totalBytes=0;}
  prune(){for(const[url,entry]of this.cache)if(entry.expires<=this.clock()){this.cache.delete(url);this.totalBytes-=entry.bytes.length;}for(const[id,times]of this.attempts){const recent=times.filter(t=>this.clock()-t<60_000);if(recent.length)this.attempts.set(id,recent);else this.attempts.delete(id);}}
  async get(source,accountId){
    if(this.abort.signal.aborted)throw new OnlinePdfError('The online reader is shutting down.');
    if(!allowedOnlinePdfUrl(source.url))throw new OnlinePdfError('Unsupported PDF source.',400,'UNSUPPORTED_PDF_SOURCE');
    this.prune();
    const cached=this.cache.get(source.url);if(cached)return cached.bytes;
    const attempts=this.attempts.get(accountId)||[];
    if(attempts.length>=6)throw new OnlinePdfError('Too many online reading requests. Please wait a minute.',429,'ONLINE_PDF_RATE_LIMIT');
    if(this.pending.has(source.url))return this.pending.get(source.url);
    if(this.pending.size>=3)throw new OnlinePdfError('The online reader is busy. Please retry shortly.',429,'ONLINE_PDF_BUSY');
    attempts.push(this.clock());this.attempts.set(accountId,attempts);
    const promise=Promise.resolve().then(()=>this.fetchPdf(source.url,{signal:AbortSignal.any([this.abort.signal,AbortSignal.timeout(onlinePdfTimeoutMs(source.url))])})).then(bytes=>{
      if(this.abort.signal.aborted)throw new OnlinePdfError('The online reader is shutting down.');
      if(!Buffer.isBuffer(bytes)||bytes.length>onlinePdfByteLimit(source.url)||bytes.subarray(0,5).toString()!=='%PDF-')throw new OnlinePdfError('Invalid online PDF response.');
      while(this.totalBytes+bytes.length>this.maxCacheBytes&&this.cache.size){const oldest=this.cache.keys().next().value;this.totalBytes-=this.cache.get(oldest).bytes.length;this.cache.delete(oldest);}
      if(bytes.length<=this.maxCacheBytes){this.cache.set(source.url,{bytes,expires:this.clock()+5*60_000});this.totalBytes+=bytes.length;}
      return bytes;
    }).finally(()=>this.pending.delete(source.url));
    this.pending.set(source.url,promise);return promise;
  }
}
export function pdfByteRange(header,size){
  if(!header)return null;
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!match||(!match[1]&&!match[2]))throw new OnlinePdfError('Invalid byte range.',416,'INVALID_RANGE');
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=size||(!match[1]&&Number(match[2])===0))throw new OnlinePdfError('Invalid byte range.',416,'INVALID_RANGE');
  return {start,end};
}
