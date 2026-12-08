import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';

const blocked = new net.BlockList();
for (const [base, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(base, bits, 'ipv4');
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [base, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) blocked.addSubnet(base, bits, 'ipv6');

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export async function requestPublicHttps(url, { signal, headers, resolver = dns.lookup, requestImpl = https.request }) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('A public HTTPS URL is required.');
  signal?.throwIfAborted();
  let abort;
  const cancelled = signal && new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  let addresses;
  try {
    const resolved = resolver(url.hostname, { all: true, verbatim: true });
    addresses = await (cancelled ? Promise.race([resolved, cancelled]) : resolved);
  } catch (error) {
    throw Object.assign(new Error('The public host could not be resolved.', { cause: error }), { code: 'PUBLIC_DNS_FAILED' });
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw Object.assign(new Error('The host did not resolve to a public address.'), { code: 'PUBLIC_ADDRESS_BLOCKED' });
  }
  const selected = addresses.find(({ family }) => family === 4) ?? addresses[0];
  // TLS still verifies the URL's hostname. The socket uses exactly the address that passed validation.
  return new Promise((resolve, reject) => {
    const request = requestImpl(url, {
      agent: false, signal, headers,
      lookup: (_hostname, options, callback) => options?.all
        ? callback(null, [selected])
        : callback(null, selected.address, selected.family),
    }, resolve);
    request.once('error', reject);
    request.end();
  });
}
