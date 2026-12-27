# Read the publisher edition

Open a saved paper in the library as admin and choose **Read publisher**. The document opens in a new tab. An isolated Firefox session visits the official article page and requests the PDF it links to, or returns visible article text when supported. The [MCP server](agent-access.md) can read individual pages. Both use the same recent document for five minutes. A different article replaces it. Text extraction uses the PDF sandbox and temporary files are removed after extraction.

The reader supports individual articles on IEEE Xplore, ACM Digital Library, Springer Link, Nature, ScienceDirect, Wiley and PLOS. It accepts a saved DOI or a supported article URL. Availability depends on the site, subscription and browser session. A login prompt, challenge, missing full text or outage can still prevent access. Use the official link for interactive sign-in. This helper has a separate session and never imports cookies from a personal browser. It does not send subscription content to the shared search index or substitute a preprint in this view.

## Optional local browser

Use a trusted single-user host with Firefox, geckodriver, Xvfb, xauth and Node.js 22 or later. Run the following from the web directory as the same OS user as the library. Use a private directory visible to both services. Keep the helper on its own virtual display. Its Unix socket is a local access credential. Allow access only to trusted processes. Do not expose the socket or WebDriver to the network.

```sh
export LITRALIB_PUBLISHER_SOCKET="$XDG_RUNTIME_DIR/litralib-browser/reader.sock"
install -d -m 700 "$(dirname "$LITRALIB_PUBLISHER_SOCKET")"
# Optional for institutions using OpenAthens
export LITRALIB_OPENATHENS_DOMAIN=example.edu
xvfb-run -a node scripts/publisher-browser.mjs
```

Set the same `LITRALIB_PUBLISHER_SOCKET` in the web process and restart it. The helper starts a temporary browser profile on demand and closes it after five idle minutes. Set `GECKODRIVER` to its executable if it is outside PATH. The helper handles one article at a time. Only enable it where your institution and the publisher permit this use. Leave the socket variable unset to disable access.

## Verification and outages

When the publisher requires a human check, follow the article link in the new tab and complete verification on the publisher site. This lets you read there. Your browser session stays separate from the library and MCP. The MCP tool returns an error with code `PUBLISHER_VERIFICATION_REQUIRED` and the canonical article URL. For `PUBLISHER_OUTAGE`, wait at least `retryAfterSeconds` before trying again. The library pauses browser visits to the affected host for one minute. The next request after that interval tries again. There is no background polling.

## Optional ScienceDirect full text

With the local reader enabled, administrators with approved [Elsevier Article Retrieval API access](https://dev.elsevier.com/documentation/FullTextRetrievalAPI.wadl) can set `LITRALIB_ELSEVIER_API_KEY` in the web service environment and restart the web service. Keep this key out of browser, helper and MCP settings. Confirm that your entitlement permits full-text XML and your intended use.

For a ScienceDirect article, the reader first requests the FULL view from the official API by publication item identifier (PII). It sends the key only to the API host and follows no redirects. It accepts a matching XML article body, displayed as plain text and returned by MCP in numbered blocks with format `xml`. If the API is unavailable or returns only metadata, the reader tries the normal publisher page. With no key it goes straight to the browser.

## Public copies and background indexing

In **Settings → Library → PDF text search**, enable **Index online PDFs** and **Find open PDFs by DOI**. The latter is off by default. For a missing source or a failed direct download, the server sends the DOI to enabled OpenAlex and Semantic Scholar plugins. It checks the returned DOI, accepts only supported public PDF URLs, validates the download and indexes the text. Reload the library after indexing to read the resulting edition. It may be a preprint. Turning off DOI discovery removes derived editions from search and leaves saved attachments intact.

Use `get_pdf_access` with a library token to inspect the queue. A pending paper gets priority. A lookup failure is reported as `lookup-unavailable`, a missing supported open copy as `no-open-pdf`, and a failed transfer as `download`. Check the plugin settings if lookup is disabled.
