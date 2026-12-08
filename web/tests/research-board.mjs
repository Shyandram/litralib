// A research map opens on the Storyline. Suites that work the canvas call showMap(page) after opening a map (load,
// New, an example, Refresh, a saved-map choice, a restore): it waits for the page to draw the map, then on a phone
// first shows the board, then picks Map.
export async function showMap(page) {
  await page.locator('.research-visual-graph[data-graph-ready=true]').first().waitFor({ state: 'attached' });
  const board = page.locator('#map-view-map');
  if (await board.isVisible() && await board.getAttribute('aria-pressed') !== 'true') await board.click();
  const mode = page.locator('#map-mode-map');
  if (await mode.getAttribute('aria-pressed') === 'false') await mode.click();
  await page.waitForFunction(() => {
    const visual = document.querySelector('#map-visual'), box = visual?.querySelector('.research-graph-canvas')?.getBoundingClientRect();
    return Boolean(box && box.width > 0 && box.height > 0 && getComputedStyle(visual).visibility !== 'hidden');
  });
}
