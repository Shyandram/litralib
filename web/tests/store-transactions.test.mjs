import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SettingsStore } from "../src/settings-store.mjs";
import { AgentTokens } from "../src/agent-tokens.mjs";
import { ResearchProposals } from "../src/research-proposals.mjs";
import { ResearchWorkspaces } from "../src/research-workspaces.mjs";

const directory = () => fs.mkdtemp(path.join(os.tmpdir(), "litralib-transactions-"));
// Makes the next `count` writes of a store fail like a full disk, then restores normal writes.
function failWrites(store, count = 1) {
  const original = store.persist;
  let remaining = count;
  store.persist = function (...args) {
    if (remaining-- > 0) return Promise.reject(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
    return original.apply(this, args);
  };
}

async function settingsWithAccount() {
  const file = path.join(await directory(), "settings.json");
  const settings = new SettingsStore(file);
  await settings.initialize();
  const [account] = await settings.createAccounts([{ username: "reader", displayName: "Reader", role: "user", password: "reader-pass-123" }]);
  return { settings, file, account };
}

test("A settings change that cannot be saved is rolled back and not saved by the next write", async () => {
  const { settings, file, account } = await settingsWithAccount();
  failWrites(settings);
  await assert.rejects(settings.changeAccountDisplayName(account.id, "Unsaved Name"), /disk full/);
  assert.equal(settings.accountById(account.id).displayName, "Reader");
  await settings.setPendingVisitorAccess(true);
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(saved.accounts.find((item) => item.id === account.id).displayName, "Reader");
  assert.equal(saved.signup.pendingVisitorAccess, true);
});

test("A rejected settings change leaves no partial edits behind", async () => {
  const { settings, account } = await settingsWithAccount();
  const before = structuredClone(settings.data);
  await assert.rejects(settings.createAccounts([{ username: "fresh-one", role: "user", password: "fresh-pass-123" }, { username: "reader", role: "user", password: "other-pass-123" }]), /already exists/);
  assert.deepEqual(settings.data, before);
  failWrites(settings);
  await assert.rejects(settings.bulkUpdateAccounts([account.id], "disable"), /disk full/);
  assert.equal(settings.accountById(account.id).enabled, true);
  assert.equal(settings.accountById(account.id).sessionVersion, before.accounts[0].sessionVersion);
});

test("Simultaneous settings changes do not undo each other when one save fails", async () => {
  const { settings, file, account } = await settingsWithAccount();
  failWrites(settings);
  const [failed, succeeded] = await Promise.allSettled([
    settings.changeAccountDisplayName(account.id, "Lost Name"),
    settings.setFulltextOnline(true),
  ]);
  assert.equal(failed.status, "rejected");
  assert.equal(succeeded.status, "fulfilled");
  assert.equal(settings.data.fulltextOnline, true);
  assert.equal(settings.accountById(account.id).displayName, "Reader");
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(saved.fulltextOnline, true);
  assert.equal(saved.accounts[0].displayName, "Reader");
});

test("A research map save that fails leaves settings unchanged and a later settings write does not save it", async () => {
  const { settings, file, account } = await settingsWithAccount();
  const research = new ResearchWorkspaces(settings, { getPaper: () => null, getSummary: () => null, canReadInsights: () => false });
  const identity = { accountId: account.id, username: "reader", role: "user" };
  failWrites(settings);
  await assert.rejects(research.save(null, { question: "Does it hold?", paperIds: [], subquestions: [], findings: [] }, identity), /disk full/);
  assert.equal(research.list(identity).length, 0);
  await settings.setPendingVisitorAccess(true);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).researchWorkspaces.length, 0);
});

test("An agent token that cannot be saved is not usable", async () => {
  const tokens = new AgentTokens({ file: path.join(await directory(), "agent-tokens.json") });
  await tokens.initialize();
  failWrites(tokens);
  const identity = { accountId: "account-1", role: "user" };
  await assert.rejects(tokens.create(identity, { name: "Laptop", scopes: ["library:read"] }, "credential"), /disk full/);
  assert.equal(tokens.list("account-1").length, 0);
  const { token, record } = await tokens.create(identity, { name: "Laptop", scopes: ["library:read"] }, "credential");
  failWrites(tokens);
  await assert.rejects(tokens.revoke("account-1", record.id), /disk full/);
  assert.equal(tokens.authenticate(token)?.id, record.id, "a revoke that was not saved is not reported as done");
});

test("A proposal decision that cannot be saved stays pending", async () => {
  const proposals = new ResearchProposals({ file: path.join(await directory(), "research-proposals.json") });
  await proposals.initialize();
  const set = await proposals.create({ accountId: "a", workspaceId: "w", signature: "s", source: { kind: "agent" }, report: { recommendations: [{ id: "r1" }] } });
  const itemId = Object.keys(set.items)[0];
  failWrites(proposals);
  await assert.rejects(proposals.setItemStatus("a", set.id, itemId, "accepted"), /disk full/);
  assert.equal(proposals.get("a", set.id).items[itemId], "pending");
});

test("Writes stop at the same aggregate limits a restore accepts, and the full store still round-trips", async () => {
  const { SETTINGS_LIMITS } = await import("../src/settings-store.mjs");
  const { settings } = await settingsWithAccount();
  // Fill to the limit directly; creating 2,000 password hashes through the API would be slow.
  const template = settings.data.accounts[0];
  while (settings.data.accounts.length < SETTINGS_LIMITS.accounts) {
    const index = settings.data.accounts.length;
    settings.data.accounts.push({ ...structuredClone(template), id: crypto.randomUUID(), username: `filler-${index}`, passwordHash: "", role: "visitor" });
  }
  await assert.rejects(settings.createAccounts([{ username: "one-too-many", role: "visitor" }]), /at most 2,000 accounts/);
  await assert.rejects(settings.createSignupApplication({ username: "late-applicant", password: "late-pass-1234" }), /queue is full/);
  assert.equal(settings.data.accounts.length, SETTINGS_LIMITS.accounts);
  const restored = settings.prepareRestore(settings.snapshot());
  assert.equal(restored.accounts.length, SETTINGS_LIMITS.accounts);

  while (settings.data.sharedTags.length < SETTINGS_LIMITS.sharedTags) settings.data.sharedTags.push({ id: crypto.randomUUID(), name: `tag ${settings.data.sharedTags.length}`, ownerId: "admin", memberIds: [], paperIds: [], createdAt: "2026-11-07T00:00:00.000Z", updatedAt: "2026-11-07T00:00:00.000Z" });
  await assert.rejects(settings.createSharedTag({ name: "one more", ownerId: "admin" }), /shared tag limit/);
  assert.equal(settings.data.sharedTags.length, SETTINGS_LIMITS.sharedTags);
});
