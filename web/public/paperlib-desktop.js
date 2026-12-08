import { parseAuthorNames } from "./author-search.js?v=0.22.0";

export const PAPERLIB_DESKTOP_SOCKET = "ws://127.0.0.1:21992";

function escapeAttribute(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function authorNames(authors) {
  return parseAuthorNames(authors).map(({ name }) => name);
}

function metadataTag(name, value) {
  return value ? `<meta name="${name}" content="${escapeAttribute(value)}">` : "";
}

export function paperlibImportDocument(paper = {}) {
  const tags = [
    metadataTag("citation_title", paper.title),
    ...authorNames(paper.authors).map((author) => metadataTag("citation_author", author)),
    metadataTag("citation_publication_date", paper.year),
    metadataTag(paper.type === "inproceedings" ? "citation_conference_title" : "citation_journal_title", paper.journal || paper.booktitle),
    metadataTag("citation_doi", paper.doi),
    metadataTag("citation_arxiv_id", paper.arxiv),
    metadataTag("citation_abstract_html_url", paper.url),
    metadataTag("description", paper.abstract),
  ].filter(Boolean).join("");
  return `<!doctype html><html><head><title>${escapeAttribute(paper.title || "Indexed paper")}</title>${tags}</head><body></body></html>`;
}

export function paperlibImportMessage(paper, id = 1, fallbackUrl = "") {
  const url = paper.url
    || (paper.doi ? `https://doi.org/${String(paper.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "")}` : "")
    || (paper.arxiv ? `https://arxiv.org/abs/${String(paper.arxiv).replace(/^arxiv:\s*/i, "")}` : "")
    || fallbackUrl;
  return {
    id,
    type: "import",
    value: {
      url,
      document: paperlibImportDocument(paper),
      cookies: "",
      options: { downloadPDF: false, tags: [] },
    },
  };
}

export function sendToDesktopPaperlib(papers, { WebSocketClass = globalThis.WebSocket, fallbackUrl = "", timeoutMs = 30_000, onProgress = () => {} } = {}) {
  if (!WebSocketClass) return Promise.reject(new Error("This browser does not support the Paperlib desktop bridge."));
  if (!Array.isArray(papers) || papers.length === 0) return Promise.reject(new Error("Select at least one paper first."));
  return new Promise((resolve, reject) => {
    let settled = false;
    let imported = 0;
    let timer;
    const socket = new WebSocketClass(PAPERLIB_DESKTOP_SOCKET);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      if (error) reject(error);
      else resolve({ imported: papers.length });
    };
    const sendNext = () => {
      if (imported >= papers.length) return finish();
      clearTimeout(timer);
      timer = setTimeout(() => finish(new Error("Desktop Paperlib did not respond.")), timeoutMs);
      socket.send(JSON.stringify(paperlibImportMessage(papers[imported], imported + 1, fallbackUrl)));
    };
    socket.addEventListener("open", sendNext);
    socket.addEventListener("message", (event) => {
      try {
        const reply = JSON.parse(event.data);
        if (Number(reply.id) !== imported + 1) return;
        if (reply.value !== "successful") return finish(new Error("Desktop Paperlib could not index this record."));
        imported += 1;
        onProgress({ imported, total: papers.length });
        sendNext();
      } catch {
        finish(new Error("Desktop Paperlib returned an invalid response."));
      }
    });
    socket.addEventListener("error", () => finish(new Error("Could not connect to desktop Paperlib.")));
  });
}
