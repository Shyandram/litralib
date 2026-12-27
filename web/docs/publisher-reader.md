# Read the publisher edition

Open a saved paper in the library as admin and choose **Read publisher**. The document opens in a new tab. For supported sites that permit browser retrieval, an isolated Firefox session visits the official article page and requests the PDF it links to, or returns visible article text when supported. The [MCP server](agent-access.md) can read individual pages. Both use the same recent document for five minutes. A different article replaces it. Text extraction uses the PDF sandbox and temporary files are removed after extraction.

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

To offer additional access options, set either or both of the following variables in the web service and restart it.

| Variable | Value |
|---|---|
| `LITRALIB_OPENURL_RESOLVER` | Your institution’s public HTTPS OpenURL base, such as `https://library.example.org/openurl`. Omit query parameters, fragments and credentials. |
| `LITRALIB_LIBKEY_ID` | Your library’s numeric identifier for [LibKey.io institution links](https://support.thirdiron.com/support/solutions/articles/72000569837-libkey-io-technical-faq). |

When direct reading fails, **Find PDF via LibKey** and **View library holdings** use the paper DOI. The corresponding MCP error fields are `libKeyUrl` and `libraryUrl`. The server builds these links locally. Following a link sends the DOI to that service. A listing indicates a possible route to the article. Availability still depends on the site and your access.

With Crossref enabled, **Index link** can identify a pasted ScienceDirect, Springer Link or Nature URL using the publication item identifier (PII) or DOI. The reader can also look up an identifier for a URL-only paper when building institutional links after a failed read. Crossref receives the identifier without the original query string or private fields. The library checks the registered article URL and rejects ambiguous records. Bookmarked papers stay unchanged.

## ScienceDirect

[Elsevier limits programmatic website access](https://www.elsevier.support/sciencedirect/answer/why-am-i-getting-an-error-message-indicating-that-my-ip-address-has-been-blocked). Use **Open ScienceDirect** in your own browser. If an institution login is needed, choose the institution on the publisher page. The local Firefox service never opens a ScienceDirect target.

With the local reader enabled, administrators with approved [Elsevier Article Retrieval API access](https://dev.elsevier.com/documentation/FullTextRetrievalAPI.wadl) can set `LITRALIB_ELSEVIER_API_KEY` in the web service environment and restart it. Keep the key out of browser, helper and MCP settings. Confirm that your entitlement covers full-text XML and your intended use.

The reader requests the FULL view by PII, sends the key only to the API host and follows no redirects. It accepts a matching article body, displays plain text and returns numbered blocks with format `xml`. When the API is unconfigured or cannot return matching full text, the reader offers interactive links.

## Optional five-minute access to a downloaded PDF

If you have permission to share the text of an individual PDF with a connected MCP client, save the DOI on the paper and open **Read publisher**. When direct retrieval fails, expand **Use a downloaded PDF with one MCP client**. Choose the PDF and an active token of yours with both `library:read` and `publisher:read`. Select **Share text for 5 minutes**.

The browser reads the PDF locally and checks the first page for the saved DOI. The original file and file name stay local. The server receives extracted text, checks the DOI again and holds one selection per account in memory. The limits are 50 MiB per PDF, 1,000 pages and two million characters. This check catches file mixups. It cannot verify the source of a file.

Use `read_publisher_page` with `source` set to `selected_pdf`. The default call still requests the publisher directly. The selection is never attached to the paper or indexed. Choose **Stop sharing** to revoke access early. Sharing another document replaces the previous selection. Closing the tab leaves the five-minute expiry in effect. A connected client can retain text already received.

## Public copies and background indexing

In **Settings → Library → PDF text search**, enable **Index online PDFs** and **Find open PDFs by DOI**. The latter is off by default. For a missing source or a failed direct download, the server sends the DOI to enabled OpenAlex and Semantic Scholar plugins. It checks the returned DOI, accepts only supported public PDF URLs, validates the download and indexes the text. Reload the library after indexing to read the resulting edition. It may be a preprint. Turning off DOI discovery removes derived editions from search and leaves saved attachments intact.

Use `get_pdf_access` with a library token to inspect the queue. A pending paper gets priority. A lookup failure is reported as `lookup-unavailable`, a missing supported open copy as `no-open-pdf`, and a failed transfer as `download`. Check the plugin settings if lookup is disabled.
