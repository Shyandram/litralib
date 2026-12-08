import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PaperThumbnails } from "../src/paper-thumbnails.mjs";

const jpeg = Buffer.from("fake-jpeg");
const fresh = async (render, now = () => 0) => new PaperThumbnails({ dir: path.join(await fs.mkdtemp(path.join(os.tmpdir(), "litralib-thumbs-")), "thumbnails"), render, now });

test("Thumbnails render once in the background, then come from the disk cache", async () => {
  let renders = 0, loads = 0;
  const thumbnails = await fresh(async () => { renders++; return jpeg; });
  const source = { fingerprint: "pdf:a.pdf:10", load: async () => { loads++; return Buffer.from("%PDF-1.4"); } };
  assert.equal(await thumbnails.get("p1", source), null, "the first request does not wait");
  assert.deepEqual(await thumbnails.get("p1", source, { waitMs: 1000 }), jpeg);
  assert.deepEqual(await thumbnails.get("p1", source), jpeg);
  assert.equal(renders, 1);
  assert.equal(loads, 1);
  assert.notEqual(thumbnails.file("p1", "pdf:a.pdf:10"), thumbnails.file("p1", "pdf:b.pdf:10"), "a replaced PDF gets a new thumbnail");
});

test("Renders run one at a time and a failure is not retried immediately", async () => {
  let active = 0, peak = 0, clock = 0, attempts = 0;
  const thumbnails = await fresh(async () => { active++; peak = Math.max(peak, active); await new Promise((resolve) => setTimeout(resolve, 10)); active--; return jpeg; }, () => clock);
  const source = (id) => ({ fingerprint: id, load: async () => Buffer.from("%PDF-1.4") });
  await Promise.all(["a", "b", "c"].map((id) => thumbnails.get(id, source(id), { waitMs: 2000 })));
  assert.equal(peak, 1);
  const failing = { fingerprint: "bad", load: async () => { attempts++; throw new Error("unreachable"); } };
  assert.equal(await thumbnails.get("bad", failing, { waitMs: 1000 }), null);
  assert.equal(await thumbnails.get("bad", failing, { waitMs: 1000 }), null);
  assert.equal(attempts, 1, "a failed source waits before it is tried again");
  clock += 7 * 60 * 60_000;
  await thumbnails.get("bad", failing, { waitMs: 1000 });
  assert.equal(attempts, 2);
});
