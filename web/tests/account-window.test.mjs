import test from "node:test";
import assert from "node:assert/strict";
import { createAccountWindow } from "../src/account-window.mjs";

test("each account has its own window of requests; a full one refuses until its time is up", () => {
  let now = 1_000;
  const window = createAccountWindow({ points: 3, ms: 60_000, now: () => now });
  for (let at = 0; at < 3; at++) assert.equal(window.take("a"), true);
  assert.equal(window.take("a"), false, "the fourth in a minute");
  assert.equal(window.take("b"), true, "another account is untouched by a's burst");
  now += 59_999;
  assert.equal(window.take("a"), false, "still the same minute");
  now += 1;
  assert.equal(window.take("a"), true, "a new minute starts over");
  assert.equal(window.take("a"), true);
});

test("old windows are forgotten, and a refused request spends nothing", () => {
  let now = 0;
  const window = createAccountWindow({ points: 1, ms: 1_000, now: () => now });
  assert.equal(window.take("a"), true);
  for (let at = 0; at < 5; at++) assert.equal(window.take("a"), false);
  now = 1_000;
  assert.equal(window.take("a"), true, "the refusals did not stretch the window");
  for (let n = 0; n < 50; n++) window.take("acc" + n);
  now = 5_000;
  window.take("z");
  assert.equal(window.size(), 1, "only the live window is kept");
});
