import { app } from 'electron';
import path from 'node:path';
import os from 'node:os';
const profile = process.env.LITRALIB_TEST_USER_DATA;
if (!profile || !path.resolve(profile).startsWith(path.join(os.tmpdir(), 'litralib-native-'))) throw new Error('A temporary test profile is required.');
app.setPath('userData', profile);
await import('../main.mjs');
