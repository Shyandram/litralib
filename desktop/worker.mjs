import { startLocalLibrary } from './local-server.mjs';

let library;
try {
  library = await startLocalLibrary({ dataDir: process.argv[2] });
  process.parentPort.postMessage({ type: 'ready', origin: library.origin, cookie: library.cookie });
  process.parentPort.on('message', async ({ data }) => {
    if (data === 'stop') { await library.close(); process.exit(0); }
  });
} catch (error) {
  process.parentPort.postMessage({ type: 'error', message: error.message });
  process.exitCode = 1;
}
