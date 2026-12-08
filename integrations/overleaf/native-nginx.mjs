// SPDX-License-Identifier: AGPL-3.0-only
// Reuse upstream's output-file routing and symlink restrictions, on a private port.
export function nativeOutputConfig(upstream, runtime, outputPort = 18333) {
  if (!Number.isInteger(outputPort) || outputPort < 1024 || outputPort > 65535) throw new Error('Invalid native output port')
  const quote = value => '"' + value.replace(/[\\"$]/g, '\\$&') + '"'
  const root = runtime.replace(/[\\"$]/g, '\\$&')
  if (upstream.split('listen 8080;').length !== 2) throw new Error('Upstream output listener changed')
  const server = upstream.replace('listen 8080;', `listen 127.0.0.1:${outputPort};`)
    .replace(/(root|alias) \/var\/lib\/overleaf\/data\/output([^;]*);/g, (_match, directive, suffix) => `${directive} "${root}/data/outputDir${suffix}";`)
  if (/\b(?:root|alias) \/var\/lib\//.test(server)) throw new Error('Unmapped upstream output path')
  return `daemon off;
worker_processes 1;
pid ${quote(runtime + '/nginx.pid')};
error_log ${quote(runtime + '/logs/nginx-error.log')};
events { worker_connections 256; }
http {
  access_log off;
  client_body_temp_path ${quote(runtime + '/data/nginx/client-body')};
  proxy_temp_path ${quote(runtime + '/data/nginx/proxy')};
  fastcgi_temp_path ${quote(runtime + '/data/nginx/fastcgi')};
  uwsgi_temp_path ${quote(runtime + '/data/nginx/uwsgi')};
  scgi_temp_path ${quote(runtime + '/data/nginx/scgi')};
${server}
}
`
}
