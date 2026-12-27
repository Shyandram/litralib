# Read the publisher edition

Choose **Read publisher** on a saved paper. Your browser opens the official article or DOI in a new tab using the current device’s network and publisher sign-in. The browser builds the links locally, even when the library server has no publisher access. This requires no browser extension or extra program. A publisher may ask you to sign in or complete verification.

If access fails, try **Library holdings**. Your institution may list an entitled copy even when **LibKey** does not recognize the DOI. When only an article URL is available, **Institutional access** can open it through your institution’s sign-in service.

**Read via server** is a separate option for admins when the library host has access. The [MCP server](agent-access.md) also uses this connection. Only the publisher can supply article content to the reader. Your browser’s cookies, pages and downloads stay separate.

Where the publisher permits it, an isolated Firefox session visits the official article page and requests the linked PDF or reads the visible article text. Each reader keeps its most recent document for five minutes. A different article replaces it. PDF text extraction runs in a sandbox and removes temporary files afterward.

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

## Institutional links and outages

The admin reader and MCP return the official article URL when the publisher requires a human check (`PUBLISHER_VERIFICATION_REQUIRED`) or interactive access (`PUBLISHER_BROWSER_REQUIRED`). Open the link and complete verification in your own browser. Access stays in that browser. If the site is down (`PUBLISHER_OUTAGE`), the library pauses requests to that host for one minute. The reader enables **Retry publisher** when the pause ends. MCP reports `retryAfterSeconds`. Neither one polls the publisher in the background.

To offer institutional links, set the applicable variables in the web service and restart it.

| Variable | Value |
|---|---|
| `LITRALIB_OPENURL_RESOLVER` | Your institution’s public HTTPS OpenURL base, such as `https://library.example.org/openurl`. Omit query parameters, fragments and credentials. |
| `LITRALIB_LIBKEY_ID` | Your library’s numeric identifier for [LibKey.io institution links](https://support.thirdiron.com/support/solutions/articles/72000569837-libkey-io-technical-faq). |
| `LITRALIB_OPENATHENS_DOMAIN` | Your institution’s [OpenAthens redirector](https://docs.openathens.net/libraries/create-redirector-links) domain, such as `example.edu`. Set this in the web service for browser links, separately from the optional helper. |

**LibKey** and **Library holdings** use the DOI. For an article URL without a DOI, **Institutional access** uses the normalized official URL with OpenAthens, where configured. Following a link sends the public identifier to that service. Availability depends on the provider and your institution. MCP errors can include `libKeyUrl`, `libraryUrl` or `institutionUrl`.

With Crossref enabled, **Index link** can identify a pasted ScienceDirect, Springer Link or Nature URL using the publication item identifier (PII) or DOI. The reader can also look up an identifier for a URL-only paper when building institutional links after a failed read. Crossref receives the identifier without the original query string or private fields. The library checks the registered article URL and rejects ambiguous records. Bookmarked papers stay unchanged.

## ScienceDirect

[Elsevier limits programmatic website access](https://www.elsevier.support/sciencedirect/answer/why-am-i-getting-an-error-message-indicating-that-my-ip-address-has-been-blocked). Use **Open ScienceDirect** in your own browser. If an institution login is needed, choose the institution on the publisher page. The local Firefox service never opens a ScienceDirect target.

With the local reader enabled, administrators with approved [Elsevier Article Retrieval API access](https://dev.elsevier.com/documentation/FullTextRetrievalAPI.wadl) can set `LITRALIB_ELSEVIER_API_KEY` in the web service environment and restart it. Keep the key out of browser, helper and MCP settings. Confirm that your entitlement covers full-text XML and your intended use.

The reader requests the FULL view by PII, sends the key only to the API host and follows no redirects. It accepts a matching article body, displays plain text and returns numbered blocks with format `xml`. When the API is unconfigured or cannot return matching full text, the reader offers interactive links.

## Public copies and background indexing

In **Settings → Library → PDF text search**, enable **Index online PDFs** and **Find open PDFs by DOI**. The latter is off by default. For a missing source or a failed direct download, the server sends the DOI to enabled OpenAlex and Semantic Scholar plugins. It checks the returned DOI, accepts only supported public PDF URLs, validates the download and indexes the text. Reload the library after indexing to read the resulting edition. It may be a preprint. Turning off DOI discovery removes derived editions from search and leaves saved attachments intact.

Use `get_pdf_access` with a library token to inspect the queue. A pending paper gets priority. If online indexing fails, `browser.url` opens the original article, DOI or saved public PDF when available. The same object can include `libraryUrl`, `institutionUrl` and `libKeyUrl`. Opening a link in the browser keeps the session and document on that device.

| Reason | What to do |
|---|---|
| `access-denied` | The provider refused the server request. Choose **Open original** in the PDF viewer or use the returned browser links. |
| `no-open-pdf` | No supported open copy was found. Check the publisher or library holdings. |
| `lookup-unavailable` | The metadata service could not complete the lookup. Check the enabled plugins. |
| `download` | A transfer failed. The indexer can retry a temporary failure. |

For an unchanged paper, the indexer skips a provider that explicitly denied a file. Other eligible providers can still supply a public PDF. Changing the source or rebuilding the index starts a fresh check.
