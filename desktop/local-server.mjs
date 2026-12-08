import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPaperlibServer } from '../web/src/server.mjs';

// A dedicated desktop library; never open or modify a deployed web library.
export async function startLocalLibrary({ dataDir, port = 3211 }) {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const passwordFile = path.join(dataDir, 'desktop-password');
  try {
    await fs.writeFile(passwordFile, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const password = await fs.readFile(passwordFile, 'utf8');
  const application = await createPaperlibServer({
    dataDir, pdfDir: path.join(dataDir, 'pdfs'),
    host: '127.0.0.1', port, password,
    publicOrigin: '', cookieSecure: false, pdfUploadEnabled: true,
  });
  try {
    await new Promise((resolve, reject) => {
      application.server.once('error', reject);
      application.server.listen(port, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${application.server.address().port}`;
    const login = await fetch(`${origin}/api/session`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password }),
    });
    // If the owner changed the Admin password, preserve it and show the normal login.
    const cookie = login.ok ? login.headers.get('set-cookie')?.split(';')[0] : null;
    if (!login.ok && login.status !== 401) throw new Error(`Local login failed (${login.status}).`);
    return { application, origin, cookie, close: () => application.close() };
  } catch (error) {
    application.server.close();
    throw error;
  }
}
