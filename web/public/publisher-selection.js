import { maxCharacters, maxPages, selectionError } from "./publisher-pdf.js";

async function localText(file) {
  if (!file?.size || file.size > 50 * 1024 * 1024) throw new Error("Choose a PDF up to 50 MiB.");
  const pdfjs = await import("./vendor/pdfjs-6.4.299/pdf.min.mjs");
  const base = new URL("./vendor/pdfjs-6.4.299/", import.meta.url);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.min.mjs", base).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: new URL("cmaps/", base).href, cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", base).href,
    isEvalSupported: false, enableXfa: false, useWasm: false,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new Error("Choose a shorter document.");
    const pages = [];
    let length = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      const text = items.map(item => (item.str || "") + (item.hasEOL ? "\n" : "")).join("").trim();
      page.cleanup();
      if ((length += text.length) > maxCharacters) throw new Error("This PDF has too much text.");
      pages.push(text);
    }
    return pages;
  } finally { await task.destroy(); }
}

async function api(path, method = "GET", body) {
  const response = await fetch(path, {
    method, credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Request failed.");
  return result.data;
}

export function offerPdf(id, doi) {
  const details = document.querySelector("details");
  if (!details.hidden) return;
  details.hidden = false;
  document.querySelector("#doi").textContent = doi;
  const endpoint = "/api/papers/" + id + "/publisher/selection";
  const notice = document.querySelector("#notice");
  const form = details.querySelector("form");
  const input = form.querySelector("input");
  const select = form.querySelector("select");
  const submit = form.querySelector("button");
  const stop = document.querySelector("#stop");
  let timer, grant;
  details.addEventListener("toggle", async () => {
    if (!details.open || grant || !form.hidden) return;
    notice.textContent = "Checking your agent tokens…";
    try {
      const { tokens } = await api("/api/settings/agent-tokens");
      const usable = tokens.filter(t => t.state === "active" && t.scopes.includes("publisher:read") && t.scopes.includes("library:read"));
      if (!usable.length) {
        notice.textContent = "Create an agent token with library and publisher access in Settings, then reopen this section.";
        return;
      }
      select.length = 1;
      for (const token of usable) select.add(new Option(token.name + " · " + token.id.slice(0, 8), token.id));
      form.hidden = false;
      notice.textContent = "Sharing replaces your previous selection.";
    } catch (error) { notice.textContent = error.message; }
  });

  function clear(message) {
    clearTimeout(timer);
    grant = null;
    notice.textContent = message;
    stop.hidden = true;
    form.hidden = false;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || grant) return;
    const tokenId = select.value;
    submit.disabled = input.disabled = select.disabled = true;
    notice.textContent = "Checking the PDF in this browser…";
    try {
      const pages = await localText(input.files[0]);
      const error = selectionError(doi, pages);
      if (error) throw new Error(error);
      grant = await api(endpoint, "POST", { tokenId, pages });
      form.reset();
      form.hidden = true;
      stop.hidden = false;
      notice.textContent = "Shared " + grant.count + " pages for five minutes. Use read_publisher_page with source selected_pdf.";
      timer = setTimeout(() => clear("Sharing expired."), 300000);
    } catch (error) {
      notice.textContent = error.message;
    } finally { submit.disabled = input.disabled = select.disabled = false; }
  });
  stop.addEventListener("click", async () => {
    if (!grant) return;
    stop.disabled = true;
    try {
      await api(endpoint, "DELETE", { id: grant.id });
      clear("Sharing stopped.");
    } catch (error) { notice.textContent = error.message; }
    finally { stop.disabled = false; }
  });
}
