import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from './pi-sandbox.mjs';
import { validateLatex } from '../public/math-policy.js';
import { jpegDimensions } from './slides-pdf.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const worker = fileURLToPath(new URL('./math-worker.mjs', import.meta.url));
const failure = () => Object.assign(new Error('This mathematical LaTeX could not be rendered safely. The original source remains available.'), { status: 400, code: 'MATH_RENDER_FAILED' });
function execute(command, args, options, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, options, (error, stdout) => error ? reject(failure()) : resolve(stdout));
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
export function safeMathSvg(svg) {
  if (typeof svg !== 'string' || Buffer.byteLength(svg) > 512_000 || !svg.startsWith('<svg ') || !svg.endsWith('</svg>')) throw failure();
  if (/<(?:script|foreignObject|image|a|style|iframe)\b|\bon\w+\s*=|\bhref\s*=|<!|url\s*\(/i.test(svg)) throw failure();
  for (const match of svg.matchAll(/<\/?([A-Za-z][\w:-]*)\b/g)) if (!['svg', 'g', 'path', 'rect', 'defs', 'use', 'line', 'polyline', 'polygon', 'circle', 'ellipse', 'text', 'title', 'desc'].includes(match[1])) throw failure();
  return svg;
}
export class MathRenderer {
  constructor(config) { this.config = config; this.cache = new Map(); this.pending = new Map(); this.active = 0; this.attempts = new Map(); this.controllers = new Set(); }
  rateLimit(accountId) {
    const now = Date.now();
    for (const [key, times] of this.attempts) if (!times.some(time => now - time < 60_000)) this.attempts.delete(key);
    const times = (this.attempts.get(accountId) || []).filter(time => now - time < 60_000);
    if (times.length >= 80) throw Object.assign(new Error('Too many math rendering requests. Please wait a minute.'), { status: 429, code: 'MATH_RATE_LIMIT' });
    this.attempts.set(accountId, [...times, now]);
  }
  async render(raw, { display = true, signal, cacheScope = 'internal' } = {}) {
    const latex = validateLatex(raw), key = crypto.createHash('sha256').update(JSON.stringify([cacheScope, latex, display])).digest('hex');
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.time < 300_000) return cached.svg;
    if (this.pending.has(key)) return this.pending.get(key);
    if (this.active >= 2) throw Object.assign(new Error('Math renderer is busy. Please retry shortly.'), { status: 429, code: 'MATH_BUSY' });
    const controller = new AbortController(); this.controllers.add(controller); this.active++;
    const promise = this.compile(latex, display, AbortSignal.any([controller.signal, ...(signal ? [signal] : [])])).then(svg => {
      this.cache.set(key, { svg, time: Date.now() });
      while (this.cache.size > 48 || [...this.cache.values()].reduce((sum, item) => sum + item.svg.length, 0) > 4_000_000) this.cache.delete(this.cache.keys().next().value);
      return svg;
    }).finally(() => { this.active--; this.pending.delete(key); this.controllers.delete(controller); });
    this.pending.set(key, promise); return promise;
  }
  async compile(latex, display, signal) {
    await assertPiSandbox(this.config);
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-math-'));
    try {
      await fs.chmod(temporary, 0o700);
      const args = await sandboxArgs({ executable: process.execPath, readable: [worker, path.join(root, 'node_modules'), path.join(root, 'package.json')], writable: [temporary], offline: true });
      const svg = await execute('/usr/bin/prlimit', ['--as=2147483648', '--cpu=5', '--fsize=1048576', '--nofile=64', '--', this.config.piSandboxCommand, ...args, process.execPath, '--max-old-space-size=128', '--disable-proto=throw', worker], { cwd: temporary, env: sandboxEnvironment(temporary), timeout: 10_000, maxBuffer: 512_000, killSignal: 'SIGKILL', signal }, JSON.stringify({ latex, display }));
      return safeMathSvg(svg);
    } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  }
  async jpeg(latex, signal, cacheScope = 'internal') {
    const svg = await this.render(latex, { signal, cacheScope }), temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-math-image-'));
    try {
      await fs.chmod(temporary, 0o700); const input = path.join(temporary, 'equation.svg'), output = path.join(temporary, 'equation.jpg');
      await fs.writeFile(input, svg, { mode: 0o600 });
      const args = await sandboxArgs({ executable: '/usr/bin/convert', readable: ['/etc/ImageMagick-6'], writable: [temporary], offline: true });
      await execute('/usr/bin/prlimit', ['--as=536870912', '--cpu=5', '--fsize=1048576', '--nofile=64', '--', this.config.piSandboxCommand, ...args, '/usr/bin/convert', '-limit', 'memory', '64MiB', '-limit', 'disk', '0', '-background', 'white', `MSVG:${input}`, '-alpha', 'remove', '-colorspace', 'sRGB', '-type', 'TrueColor', '-resize', '1600x640>', '-quality', '92', output], { cwd: temporary, env: sandboxEnvironment(temporary), timeout: 8000, maxBuffer: 1000, killSignal: 'SIGKILL', signal });
      const bytes = await fs.readFile(output); jpegDimensions(bytes); if (bytes.length > 500_000) throw failure(); return bytes;
    } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  }
  close() { for (const controller of this.controllers) controller.abort(); this.cache.clear(); this.attempts.clear(); }
}
