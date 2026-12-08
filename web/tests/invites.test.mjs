import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Invites, INVITE_ROLES } from "../src/invites.mjs";

async function fresh(now = () => Date.parse("2026-11-07T00:00:00Z")) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "litralib-invites-"));
  const invites = new Invites({ file: path.join(directory, "invites.json"), now });
  await invites.initialize();
  return { invites, file: path.join(directory, "invites.json") };
}

test("An invite is returned once, stored only as a hash, and lists without secrets", async () => {
  const { invites, file } = await fresh();
  const { token, record } = await invites.create({ role: "user", note: "New PhD student" }, "admin");
  assert.match(token, /^llin_[A-Za-z0-9_-]{43}$/);
  assert.equal(record.role, "user");
  assert.equal(record.note, "New PhD student");
  assert.equal(record.state, "open");
  assert.equal(record.expiresAt, "2026-11-14T00:00:00.000Z");
  const stored = await fs.readFile(file, "utf8");
  assert.doesNotMatch(stored, new RegExp(token));
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const [listed] = invites.list();
  assert.equal(listed.id, record.id);
  assert.equal(Object.hasOwn(listed, "hash"), false);
  assert.equal(invites.check(token).role, "user");
});

test("Invites accept only non-admin roles and bounded notes", async () => {
  const { invites } = await fresh();
  assert.deepEqual(INVITE_ROLES, ["editor-pro", "editor", "user-pro", "user", "visitor"]);
  await assert.rejects(invites.create({ role: "admin" }, "admin"), /role/i);
  await assert.rejects(invites.create({ role: "user", note: "x".repeat(121) }, "admin"), /note/i);
});

test("Redeeming consumes the invite once; failures release it; expired and revoked invites are refused", async () => {
  let clock = Date.parse("2026-11-07T00:00:00Z");
  const { invites } = await fresh(() => clock);
  const { token } = await invites.create({ role: "visitor" }, "admin");

  await assert.rejects(invites.redeem(token, async () => { throw new Error("Username @taken already exists."); }), /already exists/);
  assert.equal(invites.check(token).role, "visitor", "a failed account creation leaves the invite usable");

  const created = await invites.redeem(token, async (role) => ({ id: "account-1", username: "new-person", role }));
  assert.equal(created.role, "visitor");
  assert.equal(invites.check(token), null);
  await assert.rejects(invites.redeem(token, async () => ({ id: "x" })), /invalid|used|expired/i);
  assert.equal(invites.list()[0].state, "used");
  assert.equal(invites.list()[0].usedBy, "new-person");

  const concurrent = await invites.create({ role: "user" }, "admin");
  const results = await Promise.allSettled([1, 2].map((n) => invites.redeem(concurrent.token, async (role) => ({ id: `c${n}`, username: `c${n}`, role }))));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "two simultaneous redemptions create one account");

  const revoked = await invites.create({ role: "user" }, "admin");
  assert.equal(await invites.revoke(revoked.record.id), true);
  assert.equal(invites.check(revoked.token), null);
  assert.equal(invites.list().find((item) => item.id === revoked.record.id).state, "revoked");

  const expiring = await invites.create({ role: "user" }, "admin");
  clock += 7 * 86_400_000 + 1;
  assert.equal(invites.check(expiring.token), null);
  assert.equal(invites.list().find((item) => item.id === expiring.record.id).state, "expired");
  assert.equal(invites.check("llin_not-a-real-token"), null);
  assert.equal(invites.check(""), null);
});

test("Invites persist across restarts and a failed write does not consume the invite", async () => {
  const { invites, file } = await fresh();
  const { token } = await invites.create({ role: "user" }, "admin");
  const reopened = new Invites({ file, now: () => Date.parse("2026-11-07T00:00:00Z") });
  await reopened.initialize();
  assert.equal(reopened.check(token).role, "user");

  reopened.write = async () => { throw new Error("disk full"); };
  let accountCreated = false;
  await assert.rejects(reopened.redeem(token, async () => { accountCreated = true; return { id: "a" }; }), /disk full/);
  assert.equal(accountCreated, false, "no account is created when the invite cannot be durably consumed");
  assert.equal(reopened.check(token).role, "user");
});

test("Open invites are capped", async () => {
  const { invites } = await fresh();
  for (let index = 0; index < 50; index++) await invites.create({ role: "user" }, "admin");
  await assert.rejects(invites.create({ role: "user" }, "admin"), /revoke/i);
});
