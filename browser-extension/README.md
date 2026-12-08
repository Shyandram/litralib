# LitraLib Web Capture

Chrome Manifest V3 extension for adding the current research-paper page to the private LitraLib website.

## Install

1. Download `litralib-chrome-extension-v1.2.0.zip` from **Settings → Capture** in LitraLib, then extract it.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the extracted folder.
5. Pin **LitraLib Web Capture** to the toolbar.

## Use

Open an arXiv, publisher, CVF, DOI, or other paper page and select the extension. Check the paper preview and destination, then select **Review in LitraLib**. The website fetches richer metadata, checks for duplicates, and lets you review the record before saving. Opening the popup does not save anything.

## Update an existing installation

Extract version 1.2.0 into the folder you originally loaded (replace its old files), then click **Reload** on LitraLib Web Capture at `chrome://extensions`. Your saved server setting is preserved. Confirm that the extension shows version **1.2.0**.

If you no longer have the original folder, remove the old extension and load the newly extracted folder. Check **Server settings** again after reinstalling.

Version 1.2.0 adds readable previews, a visible destination, keyboard focus indicators, retry/error feedback, and safer server URL validation. It requires no additional permissions. Browser settings and local files cannot be captured; online PDF pages still use the existing metadata fallback.

The default server is `https://paperlib.acmlab.cc`. Change it from **Server settings** in the extension popup if needed.

The extension stores no LitraLib password, session cookie, or API token. Authentication and role permissions remain in the LitraLib website. Visitor accounts cannot add papers.

## Build and verify

From the repository root, run `node browser-extension/build.mjs` to rebuild the versioned download using the manifest version. This requires the system `zip` command. Run `node --test web/tests/extension-settings.test.mjs web/tests/branding.test.mjs` to check URL validation and verify that all shipped assets match their source files. `node web/tests/browser-extension.mjs` exercises the popup and settings with mocked Chrome APIs in Playwright; it does not replace testing the installed extension against real publisher pages.
