// The library opens in Cards by default (covered by tests/browser-library-cards.mjs). Suites written for the
// curation table wrap Playwright's chromium with this, so every new context starts in the Table view unless
// the page itself has already chosen a view.
function pinTableView() {
  try { if (!localStorage.getItem('litralib-library-view')) localStorage.setItem('litralib-library-view', 'table'); } catch {}
}

export function withTableView(chromium) {
  return {
    async launch(options) {
      const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
      const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), ...options });
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (contextOptions) => {
        const context = await newContext(contextOptions);
        await context.addInitScript(pinTableView);
        return context;
      };
      return browser;
    },
  };
}
