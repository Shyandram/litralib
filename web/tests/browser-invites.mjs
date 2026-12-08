// Browser check: Admin creates an invite link, a new person signs up with it on a phone, and the link stops working.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-invites-'));
const output = process.env.INVITE_SCREENSHOTS || path.join(dir, 'screenshots');
await fs.mkdir(output, { recursive: true });
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'invite-test-password' });
let browser;
try {
  await app.store.create({ title: 'Invite fixture paper', authors: 'Research fixture', abstract: 'A fixture.' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const errors = [];
  const watch = page => page.on('pageerror', error => errors.push(error.message));

  // Admin, desktop: create a User invite and read the link shown once.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  const admin = await desk.newPage(); watch(admin); admin.setDefaultTimeout(15000);
  await admin.goto(origin + "/?signin=1");
  await admin.locator('#invite-only-note').waitFor({ state: 'visible' });
  assert.equal(await admin.getByRole('button', { name: 'Request access' }).count(), 0);
  await admin.screenshot({ path: path.join(output, 'login-1440.png') });
  await admin.fill('#username', 'admin');
  await admin.fill('#password', 'invite-test-password');
  await admin.getByRole('button', { name: /Sign in/ }).click();
  await admin.locator('#app').waitFor({ state: 'visible' });
  await admin.locator('#users-button').click();
  const invites = admin.locator('#invites-admin');
  await invites.getByRole('button', { name: 'Create invite link' }).waitFor();
  await invites.getByLabel('Role for the new account').selectOption('user');
  await invites.getByLabel('Invite note').fill('Visiting student');
  await invites.getByRole('button', { name: 'Create invite link' }).click();
  const linkField = invites.getByRole('textbox', { name: 'Invite link' });
  await linkField.waitFor();
  const link = await linkField.inputValue();
  assert.match(link, new RegExp(`^${origin}/#invite=llin_[A-Za-z0-9_-]{43}$`));
  await invites.getByText('1 open invite').waitFor();
  await admin.screenshot({ path: path.join(output, 'admin-invite-1440.png') });

  // New person, phone: open the link, create the account, sign in.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const person = await phone.newPage(); watch(person); person.setDefaultTimeout(15000);
  await person.goto(link);
  const dialog = person.locator('#signup-dialog');
  await dialog.getByText("You're invited as User").waitFor();
  await person.screenshot({ path: path.join(output, 'signup-390.png') });
  await dialog.locator('input[name="username"]').fill('visiting-student');
  await dialog.locator('input[name="displayName"]').fill('Visiting Student');
  await dialog.locator('input[name="password"]').fill('student-pass-123');
  await dialog.locator('input[name="confirmPassword"]').fill('student-pass-123');
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(new URL(person.url()).hash, '', 'the invite token is removed from the address bar');
  assert.equal(await person.inputValue('#username'), 'visiting-student');
  await person.getByText('Account created. Sign in with your new password.').waitFor();
  await person.fill('#password', 'student-pass-123');
  await person.getByRole('button', { name: /Sign in/ }).click();
  await person.locator('#app').waitFor({ state: 'visible' });
  const session = await person.evaluate(() => fetch('/api/session').then(response => response.json()));
  assert.equal(session.data.identity.role, 'user');
  assert.equal(session.data.identity.username, 'visiting-student');

  // The same link no longer works.
  const again = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const reuse = await again.newPage(); watch(reuse); reuse.setDefaultTimeout(15000);
  await reuse.goto(link);
  await reuse.locator('#signup-dialog').getByText(/invalid, used, or expired/).waitFor();
  assert.equal(await reuse.locator('#signup-dialog button[type="submit"]').isVisible(), false);
  assert.equal(await reuse.locator('#signup-dialog input[name="username"]').isVisible(), false);
  await reuse.screenshot({ path: path.join(output, 'used-link-390.png') });

  await admin.locator('#invites-admin').getByRole('button', { name: 'Done' }).click();
  await invites.getByText('Used · used by @visiting-student').waitFor();
  assert.deepEqual(errors, []);
  console.log(`PASS: invite create → phone sign-up → sign-in → reuse refused. Screenshots: ${output}`);
} finally {
  await browser?.close();
  await app.close?.();
  app.server.close();
}
