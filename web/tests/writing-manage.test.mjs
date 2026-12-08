import test from "node:test";
import assert from "node:assert/strict";
import { inView, counts, sortProjects, ownerLabel, relativeTime, updatedLine, rowActions, bulkActions, bulkSummary, doneMessage, confirmText, copySources, canAddPaper, LABELS } from "../public/writing-manage.js";

const NOW = Date.parse("2026-11-10T12:00:00.000Z");
const row = (over) => ({ id: "a".repeat(24), name: "Draft", lastUpdated: "2026-11-09T12:00:00.000Z", access: "owner", owner: { name: "Ana" }, lastUpdatedBy: null, archived: false, trashed: false, git: null, ...over });
const own = row({ id: "1".repeat(24), name: "beta" }), shared = row({ id: "2".repeat(24), name: "Alpha", access: "edit", owner: { name: "Zoe" } });
const archived = row({ id: "3".repeat(24), name: "Old", archived: true }), trashed = row({ id: "4".repeat(24), name: "Gone", trashed: true }), sharedTrash = row({ id: "5".repeat(24), name: "Theirs", access: "view", owner: { name: "Bo" }, trashed: true });
const all = [own, shared, archived, trashed, sharedTrash];

test("views: the main three never show archived or trashed projects; Archived and Trash show only theirs", () => {
  const ids = (view) => all.filter((project) => inView(project, view)).map((project) => project.name);
  assert.deepEqual(ids("all"), ["beta", "Alpha"]);
  assert.deepEqual(ids("mine"), ["beta"]);
  assert.deepEqual(ids("shared"), ["Alpha"]);
  assert.deepEqual(ids("archived"), ["Old"]);
  assert.deepEqual(ids("trash"), ["Gone", "Theirs"]);
  assert.deepEqual(ids("nonsense"), ["beta", "Alpha"], "an unknown view is All projects");
  assert.deepEqual(counts(all), { all: 2, mine: 1, shared: 1, archived: 1, trash: 2 });
  assert.equal(inView(row({ archived: true, trashed: true }), "archived"), false, "trash wins over archive");
  assert.deepEqual(counts([row({ archived: undefined, trashed: undefined })]), { all: 1, mine: 1, shared: 0, archived: 0, trash: 0 }, "an older Writer's rows are plain projects");
});

test("the copy-from list and 'add this paper' leave out archived and trashed projects", () => {
  assert.deepEqual(copySources(all).map((project) => project.name), ["beta"]);
  assert.equal(canAddPaper(own), true); assert.equal(canAddPaper(shared), true);
  assert.equal(canAddPaper(row({ access: "view" })), false); assert.equal(canAddPaper(row({ access: "review" })), false);
  assert.equal(canAddPaper(archived), false); assert.equal(canAddPaper(trashed), false);
});

test("sort by last updated (newest first, unknown last), name, or owner (yours first), and never in place", () => {
  const list = [row({ name: "b", lastUpdated: null }), row({ name: "C", lastUpdated: "2026-11-01T00:00:00.000Z", access: "edit", owner: { name: "Zoe" } }), row({ name: "a", lastUpdated: "2026-11-09T00:00:00.000Z", access: "view", owner: { name: "bo" } })];
  const copy = [...list];
  assert.deepEqual(sortProjects(list, "updated").map((p) => p.name), ["a", "C", "b"]);
  assert.deepEqual(sortProjects(list, "name").map((p) => p.name), ["a", "b", "C"], "case does not matter");
  assert.deepEqual(sortProjects(list, "owner").map((p) => p.name), ["b", "a", "C"], "You, then bo, then Zoe");
  assert.deepEqual(sortProjects(list, "whatever").map((p) => p.name), ["a", "C", "b"]);
  assert.deepEqual(list, copy);
});

test("owner and updated wording", () => {
  assert.equal(ownerLabel(own), "You"); assert.equal(ownerLabel(shared), "Zoe"); assert.equal(ownerLabel(row({ access: "edit", owner: null })), "");
  assert.equal(relativeTime("2026-11-10T11:59:30.000Z", NOW), "just now");
  assert.equal(relativeTime("2026-11-10T12:00:30.000Z", NOW), "just now", "a clock a little ahead");
  assert.equal(relativeTime("2026-11-10T11:55:00.000Z", NOW), "5 minutes ago");
  assert.equal(relativeTime("2026-11-10T09:00:00.000Z", NOW), "3 hours ago");
  assert.equal(relativeTime("2026-11-09T10:00:00.000Z", NOW), "yesterday");
  assert.equal(relativeTime("2026-11-06T12:00:00.000Z", NOW), "4 days ago");
  assert.equal(relativeTime("2026-10-01T12:00:00.000Z", NOW), "Oct 1, 2026");
  assert.equal(relativeTime(null, NOW), ""); assert.equal(relativeTime("nope", NOW), "");
  assert.equal(updatedLine(row({ lastUpdatedBy: { name: "Bo" } }), NOW), "Updated yesterday by Bo");
  assert.equal(updatedLine(row({}), NOW), "Updated yesterday");
  assert.equal(updatedLine(row({ lastUpdated: null, lastUpdatedBy: { name: "Bo" } }), NOW), "");
});

test("which actions a row offers: rename for the owner, delete forever or leave only from Trash", () => {
  assert.deepEqual(rowActions(own), ["rename", "copy", "download", "archive", "trash"]);
  assert.deepEqual(rowActions(shared), ["copy", "download", "archive", "trash"]);
  assert.deepEqual(rowActions(archived), ["rename", "copy", "download", "unarchive", "trash"]);
  assert.deepEqual(rowActions(trashed), ["untrash", "download", "delete"]);
  assert.deepEqual(rowActions(sharedTrash), ["untrash", "download", "leave"]);
  for (const action of ["rename", "copy", "download", "archive", "unarchive", "trash", "untrash", "delete", "leave"]) assert.equal(typeof LABELS[action], "string");
  assert.deepEqual([LABELS.copy, LABELS.trash, LABELS.untrash, LABELS.delete], ["Make a copy", "Move to trash", "Restore", "Delete forever"]);
});

test("bulk actions are the ones every selected row offers (no rename or copy)", () => {
  assert.deepEqual(bulkActions([own, shared]), ["download", "archive", "trash"]);
  assert.deepEqual(bulkActions([own, archived]), ["download", "trash"]);
  assert.deepEqual(bulkActions([trashed]), ["untrash", "download", "delete"]);
  assert.deepEqual(bulkActions([trashed, sharedTrash]), ["untrash", "download"], "delete forever and leave only when all rows allow it");
  assert.deepEqual(bulkActions([sharedTrash, row({ access: "edit", trashed: true })]), ["untrash", "download", "leave"]);
  assert.deepEqual(bulkActions([]), []);
});

test("result sentences", () => {
  assert.equal(bulkSummary([{ name: "A", ok: true }, { name: "B", ok: true }, { name: "C", ok: true }]), "3 done.");
  assert.equal(bulkSummary([{ name: "A", ok: true }, { name: "B", ok: true }, { name: "C", ok: true }, { name: "Draft D", ok: false }]), "3 done, 1 could not be changed: Draft D.");
  assert.equal(bulkSummary([{ name: "A", ok: false }, { name: "B", ok: false }]), "0 done, 2 could not be changed: A, B.");
  assert.equal(doneMessage("rename"), "Renamed.");
  assert.equal(doneMessage("trash"), "Moved to trash.");
  assert.equal(doneMessage("untrash"), "Restored.");
  assert.equal(doneMessage("archive"), "Archived.");
  assert.equal(doneMessage("copy", "Draft (copy)"), "Copied as “Draft (copy)”.");
  for (const action of ["unarchive", "delete", "leave"]) assert.match(doneMessage(action), /^[A-Z].*\.$/);
});

test("confirmations name the project, or how many", () => {
  assert.deepEqual(confirmText("delete", [own]), { title: "Delete “beta” forever?", body: "It is deleted for everyone it is shared with. An administrator can still restore it for a while.", button: "Delete forever" });
  assert.equal(confirmText("delete", [own, trashed]).title, "Delete 2 projects forever?");
  assert.equal(confirmText("leave", [shared]).title, "Leave “Alpha”?");
  assert.equal(confirmText("leave", [shared]).button, "Leave");
  assert.equal(confirmText("leave", [shared, sharedTrash]).title, "Leave 2 projects?");
});
