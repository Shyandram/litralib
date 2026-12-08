import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sidebarCollapseApplies } from '../public/sidebar-state.js';

test('Sidebar collapse preserves normal mobile navigation and supports desktop/custom horizontal layouts', () => {
  for (const width of [320, 390, 760]) {
    assert.equal(sidebarCollapseApplies(width, 'auto'), false);
    assert.equal(sidebarCollapseApplies(width, 'vertical'), false);
    assert.equal(sidebarCollapseApplies(width, 'horizontal'), true);
  }
  for (const layout of ['auto', 'vertical', 'horizontal']) assert.equal(sidebarCollapseApplies(1440, layout), true);
});
