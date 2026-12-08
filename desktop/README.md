# LitraLib Reader desktop prototype

A standalone Electron window using the existing LitraLib web reader. The local service is owned by the desktop process; it binds only to loopback. PDFs, accounts and annotations live in `library/` under Electron's platform-specific application data directory. Closing the application stops the service. No separately started web server or Realm installation is needed.

From the repository root, install the web renderer dependencies with `npm --prefix web ci --ignore-scripts`. Then:

```sh
cd desktop
npm ci
npm start
```

Use File → Open PDF (Ctrl/Cmd+O), then select the paper's **Read PDF** button in LitraLib. Imports copy the PDF into the local library; they do not edit the original. Existing LitraLib upload limits apply: each PDF must be smaller than 10 MB. Duplicate records are rejected with an error; use the existing library UI to manage them. Reading, annotations and local search work without AI credentials or Internet access. Online metadata and AI remain optional existing web features.

The first launch generates a private local account password and signs the desktop window in automatically. The password is retained in a mode-0600 file in the application data directory and never passed to the renderer. If the owner changes the Admin password in Settings, subsequent launches show LitraLib's login form instead of overriding it. Do not use a server's existing data directory for this prototype.

Electron 44 includes the modern Node runtime required by LitraLib. The older root Paperlib Electron 31 runtime is not used. A working OS graphical session and Chromium sandbox are required. The 2026-10-22 validation exercised the native Electron window under Xvfb: automatic login, Research and account-reader child windows, renderer sandbox preferences and graceful shutdown all passed using an isolated temporary profile. The local service tests run with Node 22.12 or newer:

```sh
npm test
```

`npm run test:browser` additionally exercises the desktop's local service and automatic login with Chromium: PDF import, PDF.js rendering/text, page navigation, annotations panel and return to the library. It requires Playwright; existing installations can be selected through `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

This is a development prototype, not a packaged installer. PDF.js reading and private annotations reuse `web/` unchanged. Pi, sandboxed extraction and math rendering retain their existing native sandbox requirements.

Research and Local PDF reader links open account-sharing, sandboxed windows. Ordinary external HTTP(S) links open in the system browser; file/custom-protocol navigation is denied. Closing the app waits for the local service to finish persistence.

`npm run test:native` checks actual Electron navigation with an isolated temporary profile. On a headless Linux host, run `xvfb-run -a npm --prefix desktop run test:native` from the repository root, after installing both Web and desktop dependencies.
