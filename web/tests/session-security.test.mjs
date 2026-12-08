import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionActivity } from "../src/session-activity.mjs";
import { httpsRequired, secureLocation, validatePublicOrigin } from "../src/https-policy.mjs";
import { createPaperlibServer } from "../src/server.mjs";
import { loadConfig } from "../src/config.mjs";
import { sessionPayload } from "../src/auth.mjs";
import { DEFAULT_IDLE_MINUTES, DEFAULT_SESSION_HOURS, normalizeIdleMinutes, idleDurationLabel } from "../public/session-policy.js";

test('Shared session policy defaults to five days while preserving explicitly chosen shorter locks', () => {
  assert.equal(DEFAULT_IDLE_MINUTES, 7200); assert.equal(DEFAULT_SESSION_HOURS, 120);
  for (const value of [null, undefined, '', 'invalid', 999, -1]) assert.equal(normalizeIdleMinutes(value), 7200);
  for (const minutes of [15, 30, 60, 120, 240, 480, 7200]) assert.equal(normalizeIdleMinutes(String(minutes)), minutes);
  assert.equal(idleDurationLabel(7200), '5 days'); assert.equal(idleDurationLabel(30), '30 minutes');
  const previous = process.env.PAPERLIB_SESSION_HOURS;
  try {
    delete process.env.PAPERLIB_SESSION_HOURS; assert.equal(loadConfig().sessionHours, 120);
    process.env.PAPERLIB_SESSION_HOURS = '48'; assert.equal(loadConfig().sessionHours, 48);
    assert.equal(loadConfig({ sessionHours: 12 }).sessionHours, 12);
  } finally { if (previous === undefined) delete process.env.PAPERLIB_SESSION_HOURS; else process.env.PAPERLIB_SESSION_HOURS = previous; }
});

test('Default idle lock lasts five days, cannot be revived, and still respects absolute expiry and manual logout', () => {
  let now = 0; const sessions = new SessionActivity(() => now), fiveDays = 5 * 24 * 60 * 60_000;
  sessions.register('default', 10 * 24 * 60 * 60_000);
  assert.equal(sessions.get('default').minutes, 7200);
  now = fiveDays - 1; assert.ok(sessions.get('default'));
  now = fiveDays; assert.equal(sessions.get('default'), null); assert.equal(sessions.touch('default', 7200), null);
  sessions.register('absolute', now + fiveDays);
  now += fiveDays - 1; assert.ok(sessions.touch('absolute', 7200));
  now++; assert.equal(sessions.get('absolute'), null, 'Activity must not extend signed expiry');
  sessions.register('manual', now + fiveDays); sessions.remove('manual'); assert.equal(sessions.get('manual'), null);
});

test('All account roles receive five-day cookies and server idle defaults without needing frontend activity', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-five-day-session-'));
  const initial = Date.now(); let now = initial;
  const secret = 'five-day-session-test-secret';
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'session-test-password', sessionSecret: secret, sessionHours: DEFAULT_SESSION_HOURS, sessionClock: () => now });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`, cookies = [];
  try {
    for (const role of ['admin', 'editor', 'editor-pro', 'user', 'user-pro', 'visitor']) {
      if (role !== 'admin') await app.settingsStore.createAccount({ username: role, role, password: 'session-test-password' });
      const response = await fetch(origin + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ username: role, password: 'session-test-password' }) });
      assert.equal(response.status, 200);
      const header = response.headers.get('set-cookie'); assert.match(header, /Max-Age=432000/); assert.match(header, /HttpOnly/); assert.match(header, /SameSite=Strict/);
      const cookie = header.split(';')[0], signed = sessionPayload(cookie.slice(cookie.indexOf('=') + 1), secret);
      assert.ok(signed.exp >= initial + 120 * 60 * 60_000); assert.equal(signed.role, role); cookies.push(cookie);
    }
    now = initial + (5 * 24 * 60 - 1) * 60_000;
    for (const Cookie of cookies) assert.equal((await fetch(origin + '/api/papers', { headers: { Cookie } })).status, 200);
    now = initial + 5 * 24 * 60 * 60_000;
    for (const Cookie of cookies) assert.equal((await fetch(origin + '/api/papers', { headers: { Cookie } })).status, 401);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("HTTPS policy trusts only the local tunnel and uses a fixed safe destination", () => {
  const origin = "https://litralib.example.com";
  const req = (headers, address = "127.0.0.1") => ({ headers, socket: { remoteAddress: address } });
  assert.equal(httpsRequired(req({host:"localhost:3210"}), origin), false);
  assert.equal(httpsRequired(req({host:"litralib.example.com","cf-connecting-ip":"203.0.113.1","cf-visitor":'{"scheme":"https"}'}), origin), false);
  assert.equal(httpsRequired(req({host:"litralib.example.com","cf-connecting-ip":"203.0.113.1","x-forwarded-proto":"https"}), origin), false);
  assert.equal(httpsRequired(req({host:"litralib.example.com","cf-connecting-ip":"203.0.113.1","cf-visitor":'{"scheme":"http"}',"x-forwarded-proto":"https"}), origin), true);
  assert.equal(httpsRequired(req({host:"evil.test","cf-connecting-ip":"203.0.113.1","x-forwarded-proto":"https"}, "192.0.2.1"), origin), true);
  assert.equal(httpsRequired(req({host:"evil.test","x-forwarded-proto":"https"}), origin), true);
  assert.equal(secureLocation(origin, new URL("http://evil.test//evil.test/?password=secret&username=admin&q=paper")), origin+"//evil.test/?q=paper");
  assert.equal(validatePublicOrigin(origin),origin);
  for (const value of ["http://paper.test", "https://user:pwd@paper.test", "https://paper.test/path", "https://paper.test/?secret=1"]) assert.throws(()=>validatePublicOrigin(value));
});

test("Idle sessions expire without frontend cooperation; reads cannot keep them alive", () => {
  let now = 0; const sessions = new SessionActivity(() => now);
  sessions.register("first", 24*60*60_000, 30);
  assert.equal(sessions.get("first").minutes, 30);
  assert.equal(sessions.get("forged"),null);
  now = 29*60_000; assert.ok(sessions.get("first"));
  now = 30*60_000; assert.equal(sessions.get("first"),null);
  assert.equal(sessions.touch("first", 480),null);
  sessions.register("second", now+24*60*60_000);
  assert.throws(()=>sessions.touch("second",999));
  sessions.touch("second",15);now += 14*60_000;
  assert.ok(sessions.touch("second",15));now += 15*60_000;
  assert.equal(sessions.get("second"),null);
  sessions.register("third",now+1000,480);now+=1000;
  assert.equal(sessions.get("third"),null);
  sessions.register("fourth",now+1000);sessions.remove("fourth");
  assert.equal(sessions.get("fourth"),null);
});

test("Public HTTP redirects before auth, HTTP writes are rejected, and sessions expire server-side", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-session-security-"));
  let now=Date.now();
  const app = await createPaperlibServer({dataDir:dir,pdfDir:path.join(dir,"pdfs"),password:"security-test-password",publicOrigin:"https://litralib.example.com",sessionClock:()=>now});
  await new Promise(resolve=>app.server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const req=(url,options={})=>fetch(base+url,{redirect:"manual",...options});
  try {
    const headers={Host:"evil.test","cf-connecting-ip":"203.0.113.1","cf-visitor":'{"scheme":"http"}'};
    const insecure=await req("/?username=admin&password=do-not-forward&q=paper",{headers});
    assert.equal(insecure.status,301);assert.equal(insecure.headers.get("location"),"https://litralib.example.com/?q=paper");
    assert.equal((await req("/api/session",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:'{}'})).status,403);
    assert.equal((await req("/",{headers:{...headers,"cf-visitor":'{"scheme":"https"}'}})).status,200);
    const login=await req("/api/session",{method:"POST",headers:{"Content-Type":"application/json",Origin:base},body:JSON.stringify({username:"admin",password:"security-test-password"})});
    assert.equal(login.status,200);
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const authed={Cookie:cookie,Origin:base,"Content-Type":"application/json"};
    const before=await req("/api/session/activity",{method:"PUT",headers:authed,body:'{"idleMinutes":60}'});
    assert.equal(before.status,200);
    assert.equal((await req("/api/session/activity",{method:"PUT",headers:{...authed,Origin:"https://evil.test"},body:'{"idleMinutes":480}'})).status,403);
    assert.equal((await req("/api/session/activity",{method:"PUT",headers:authed,body:'{"idleMinutes":999}'})).status,400);
    now+=59*60_000;assert.equal((await req("/api/papers",{headers:authed})).status,200);
    now+=60_000;assert.equal((await req("/api/papers",{headers:authed})).status,401);
    assert.equal((await req("/api/session/activity",{method:"PUT",headers:authed,body:'{"idleMinutes":480}'})).status,401);
  } finally {app.piService.invalidate();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});
