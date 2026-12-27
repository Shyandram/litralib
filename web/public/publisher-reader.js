import { offerPdf } from "./publisher-selection.js";
import { applyTheme } from "./theme.js?v=2026-11-readray-1";

applyTheme();
const status = document.querySelector('[role="status"]');
const actions = document.querySelector("nav");
const request = sessionStorage.getItem("publisher-request");
sessionStorage.removeItem("publisher-request");
const paper = request && JSON.parse(request);
if (paper && /^[a-f0-9-]{20,80}$/i.test(paper.id)) {
  document.querySelector("h1").textContent = paper.title;
  load();
} else {
  status.textContent = "Open a paper in LitraLib and choose Read publisher.";
}

function link(value, label) {
  if (!value?.startsWith("https://")) return;
  const url = new URL(value);
  if (url.username || url.password) return;
  const anchor = document.createElement("a");
  const site = { "www.sciencedirect.com": "ScienceDirect", "www.nature.com": "Nature", "link.springer.com": "Springer Link", "doi.org": "DOI" }[url.hostname];
  anchor.textContent = label || "Open " + (site || url.hostname);
  anchor.href = url.href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  actions.append(anchor);
}
async function load() {
  actions.replaceChildren();
  status.textContent = "Opening the publisher’s article…";
  try {
    const result = await fetch("/api/papers/" + paper.id + "/publisher", { method: "POST", credentials: "same-origin" });
    if (!result.ok) {
      const { error } = await result.json();
      const { url, libraryUrl, libKeyUrl, retryAfterSeconds, selectionDoi } = error?.details || {};
      status.textContent = error?.message || "Publisher unavailable.";
      link(url);
      link(libKeyUrl, "Find PDF via LibKey");
      link(libraryUrl, "View library holdings");
      if (selectionDoi) offerPdf(paper.id, selectionDoi);
      if (retryAfterSeconds) {
        const retry = document.createElement("button");
        retry.disabled = true;
        retry.addEventListener("click", load);
        const available = Date.now() + retryAfterSeconds * 1000;
        const tick = () => {
          if (!retry.isConnected) return;
          const seconds = Math.ceil((available - Date.now()) / 1000);
          retry.disabled = seconds > 0;
          retry.textContent = seconds > 0 ? "Retry in " + seconds + " s" : "Retry publisher";
          if (seconds > 0) setTimeout(tick, 1000);
        };
        actions.append(retry);
        tick();
      }
      return;
    }
    const file = await result.blob();
    if (!["application/pdf", "text/plain"].includes(file.type.split(";")[0])) throw new Error("Unexpected document type.");
    const src = URL.createObjectURL(file);
    location.replace(src);
    setTimeout(() => URL.revokeObjectURL(src), 300000);
  } catch (error) {
    status.textContent = error.message;
  }
}
