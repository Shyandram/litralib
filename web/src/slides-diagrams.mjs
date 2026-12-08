import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from './pi-sandbox.mjs';
import { jpegDimensions } from './slides-pdf.mjs';

// Explanatory slide diagrams drawn by Manim from validated data-only specs. The
// model never writes code: fixed templates in manim/slide_diagrams.py receive
// short labels and source-checked numbers, and run offline in the Pi sandbox.
const script = fileURLToPath(new URL('./manim/slide_diagrams.py', import.meta.url));
const failure = (reason = '') => Object.assign(new Error(`Slide diagrams could not be drawn.${reason ? ` ${reason}` : ''}`), { code: 'SLIDES_DIAGRAM_FAILED' });

export async function manimAvailable(config) {
  const python = config.manimPython;
  if (!python) return false;
  return Boolean(await fs.stat(python).catch(() => null));
}

export async function renderSlideDiagrams(specs, config, signal) {
  if (!Array.isArray(specs) || !specs.length) return [];
  if (specs.length > 4) throw failure('At most four diagrams are drawn per deck.');
  await assertPiSandbox(config);
  const python = await fs.realpath(config.manimPython).catch(() => { throw failure('Manim is not installed on this server.'); });
  const environment = path.dirname(path.dirname(python));
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-diagram-'));
  try {
    await fs.chmod(temporary, 0o700);
    const readable = [script, environment];
    for (const item of ['/usr/share/fonts', '/etc/fonts', '/usr/share/fontconfig']) if (await fs.stat(item).catch(() => null)) readable.push(item);
    const args = await sandboxArgs({ executable: python, readable, writable: [temporary], offline: true });
    await new Promise((resolve, reject) => {
      const child = execFile('/usr/bin/prlimit', ['--as=3221225472', '--cpu=60', '--fsize=16777216', '--nofile=256', '--', config.piSandboxCommand, ...args, python, '-I', '-B', script], { cwd: temporary, env: { ...sandboxEnvironment(temporary), PYTHONDONTWRITEBYTECODE: '1', MPLBACKEND: 'Agg', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' }, timeout: 90_000, maxBuffer: 64_000, killSignal: 'SIGKILL', signal }, (error, _stdout, stderr) => {
        if (error) reject(failure(signal?.aborted ? '' : String(stderr || '').replace(/\/[^\s:]+/g, '').trim().slice(0, 200)));
        else resolve();
      });
      child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify({ diagrams: specs }));
    });
    const images = [];
    for (const index of specs.keys()) {
      const bytes = await fs.readFile(path.join(temporary, `diagram-${index}.jpg`));
      jpegDimensions(bytes);
      if (bytes.length > 1_500_000) throw failure('A diagram image is too large.');
      images.push(bytes);
    }
    return images;
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
