import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PANEL_WIDTHS, normalizePanelWidths, effectivePanelWidths } from "../public/panel-widths.js";

test("panel widths have safe defaults and bounded saved preferences", () => {
  assert.deepEqual(normalizePanelWidths(null), DEFAULT_PANEL_WIDTHS);
  assert.deepEqual(normalizePanelWidths({ left: -10, right: "bad" }), DEFAULT_PANEL_WIDTHS);
  assert.deepEqual(normalizePanelWidths({ left: 900, right: 200 }), { left: 480, right: 320 });
});
test("desktop panel sizing preserves the main list and the desired saved widths", () => {
  const saved = { left: 480, right: 640 };
  for (const viewport of [1181, 1280, 1440, 1920]) {
    const actual = effectivePanelWidths(saved, viewport);
    assert.ok(actual.left + actual.right <= viewport - 500);
    assert.ok(actual.left >= 240 && actual.right >= 320);
  }
  assert.deepEqual(saved, { left: 480, right: 640 });
  assert.deepEqual(effectivePanelWidths(saved, 1920), saved);
});
