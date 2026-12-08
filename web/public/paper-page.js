// The paper view at /paper/<id>?view=paper: the PDF in the reader, with Ask, Notes and Discussion beside it (a
// sheet on smaller screens). Writer quote links open here, and "Ask about this figure" (&askFigure=<n>) opens Ask
// with that figure of the gallery quoted. The rest about a paper is in the library: its details
// and "About this paper" (public/paper-about.js); any other address on this page goes there.
import { applyTheme, watchTheme } from "./theme.js?v=2026-11-readray-1";
import { communitySection } from "./community-comments.js?v=0.31.0-mentions-1";
import { paperViewHref, paperViewLayout, paperViewSource, requestedAnnotation, requestedAskFigure, requestedPage, requestedSource } from "./paper-view.js?v=2026-11-readray-1";
import { figureCaptionText } from "./figure-lightbox.js?v=2026-11-readray-1";
import { askPanel } from "./paper-ask.js?v=2026-12-ai-allowance-1";
import { notesPanel } from "./paper-notes.js?v=4";
import { canAskPi } from "./pi-permissions.js?v=0.22.0";
import { installDialogMotion } from "./workspace-motion.js?v=4-shadow";
installDialogMotion();

const PAPER_ID = /^\/paper\/([a-f0-9-]{36})\/?$/i;
const CONTRIBUTOR_ROLES = ["admin", "editor-pro", "editor", "user-pro", "user"];
const main = document.querySelector("#paper-main");
const side = document.querySelector("#paper-side");
const toastNode = document.querySelector("#paper-toast");

const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const link = (href, text, cls = "") => { const node = el("a", cls, text); node.href = href; return node; };

// Theme: the same preference the library stores.
applyTheme();
watchTheme();

let toastTimer = 0;
function toast(message, error = false) {
  clearTimeout(toastTimer);
  toastNode.textContent = message;
  toastNode.className = `toast show${error ? " error" : ""}`;
  toastTimer = setTimeout(() => { toastNode.className = "toast"; }, 3200);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  let body = options.body;
  if (body && typeof body === "object") { headers.set("Content-Type", "application/json"); body = JSON.stringify(body); }
  const response = await fetch(path, { ...options, body, headers, credentials: "same-origin" });
  const type = response.headers.get("content-type") ?? "";
  const payload = type.includes("json") ? await response.json() : await response.text();
  if (response.status === 401) { location.assign(`/#next=${encodeURIComponent(location.pathname + location.search)}`); throw new Error("Sign in to continue."); }
  if (!response.ok) { const error = new Error(payload?.error?.message ?? `Request failed (${response.status})`); error.status = response.status; throw error; }
  return payload.data ?? payload;
}

// Back to the library at this paper. When the library opened this page, go back instead, which keeps its
// scroll position and filters.
function libraryLink(paper, cls = "paper-back-link") {
  const back = link(`/#paper=${paper.id}`, "← Library", cls);
  back.addEventListener("click", (event) => {
    let from = null;
    try { from = document.referrer ? new URL(document.referrer) : null; } catch {}
    if (from?.origin === location.origin && from.pathname === "/" && history.length > 1) { event.preventDefault(); history.back(); }
  });
  return back;
}

async function load() {
  const id = location.pathname.match(PAPER_ID)?.[1]?.toLowerCase();
  const details = id ? `/#paper=${id}` : "/";
  if (!id || new URLSearchParams(location.search).get("view") !== "paper") { location.replace(details); return; }
  let session, page;
  try {
    [session, page] = await Promise.all([api("/api/session"), api(`/api/papers/${id}/page`)]);
  } catch (error) {
    main.setAttribute("aria-busy", "false");
    const message = el("div", "paper-missing");
    message.append(el("h1", "paper-title-heading", error.status === 404 ? "This paper is not in the library" : "The paper could not be loaded"), el("p", "", error.status === 404 ? "It may have been deleted." : error.message), link("/", "Back to the library", "button ghost"));
    main.replaceChildren(message);
    return;
  }
  const identity = session.identity;
  const { paper, insight } = page;
  for (const item of document.querySelectorAll(".contributor-link")) item.hidden = !CONTRIBUTOR_ROLES.includes(identity.role);
  // The phone top bar's "← Library" returns to this paper in the library too.
  document.querySelector(".paper-topbar .paper-back")?.replaceWith(libraryLink(paper, "paper-back"));
  const source = paperViewSource(paper, identity.role, requestedSource());
  // Nothing this account may read: the paper's details in the library say why.
  if (!source) { location.replace(details); return; }
  readingView(paper, identity, insight, source);
}

// The paper view: the reader mounted in the page, with the tools panel beside it (a sheet on smaller screens).
function readingView(paper, identity, insight, source) {
  document.title = `${paper.title} · Paper · LitraLib`;
  // "Abstract" and closing the reader return to the paper's details in the library.
  const abstractHref = `/#paper=${paper.id}`;
  const layout = paperViewLayout({ paper, main, side, abstractHref });
  // One header row: "← Library" and the Abstract | Paper toggle join the reader's own header (which already
  // shows the title), so the PDF keeps the height. Re-applied when the reader reopens for another source.
  const back = libraryLink(paper, "paper-back-link paper-reading-back");
  const viewToggle = main.querySelector(".paper-reading-head .paper-view-toggle");
  const mergeHeader = () => {
    const header = layout.host.querySelector(".reader-header");
    if (!header) return;
    header.prepend(back);
    if (viewToggle) header.querySelector(".reader-heading")?.after(viewToggle);
    document.body.classList.add("paper-head-merged");
  };
  main.setAttribute("aria-busy", "false");
  const readerReady = import("./reader.js?v=0.35.0-motion-2");
  let reader = null;
  readerReady.then((module) => { reader = module; }, () => {});
  // Ask: accounts that may chat with Pi and read insights here (the server checks both again).
  const asking = canAskPi(identity.role) && insight.status !== "restricted";
  let ask = null;
  const notes = CONTRIBUTOR_ROLES.includes(identity.role) ? notesPanel({ paper, api, toast }) : null;
  const showPage = (page) => readerReady.then((reader) => {
    if (!reader.goToPage(page)) location.assign(paperViewHref(paper.id, page));
    else if (layout.isSheet()) layout.closePanel();
  });
  if (asking) layout.addTab("ask", "Ask", (body) => {
    ask = askPanel({ paper, identity, api, toast, onPage: showPage,
      // An answer worth keeping becomes a private page note (Notes), which can then be kept in a map.
      ...(notes ? { onSaveNote: (note) => {
        readerReady.then((reader) => {
          const annotations = reader.readerNotes();
          if (!annotations?.draftNote(note)) { toast("Open the PDF first, then save the answer to your notes.", true); return; }
          layout.select("notes");
        });
      } } : {}) });
    body.append(ask.element);
  });
  // "Ask about this figure": figure n of the paper's gallery, quoted in Ask as "Figure 3 (p.5): <caption>".
  const askFigure = requestedAskFigure();
  if (asking && askFigure) {
    api(`/api/papers/${paper.id}/figures`).then((result) => {
      const figure = result.status === "ready" ? result.figures.find((item) => item.n === askFigure) : null;
      if (!figure) { toast("That figure is not available any more.", true); return; }
      layout.select("ask");
      ask?.quote({ page: figure.page, text: `${figure.label} (p.${figure.page}): ${figureCaptionText(figure.caption)}` });
    }).catch(() => toast("That figure is not available any more.", true));
  }
  // Notes: the reader's private annotations for this document, docked here, with Keep as evidence.
  if (notes) layout.addTab("notes", "Notes", (body) => body.append(notes.element));
  let discussionBlock = null;
  layout.addTab("discussion", "Discussion", (body) => {
    discussionBlock = communitySection({ paper, identity, api,
      currentDocument: () => reader?.readerDiscussion() ?? null,
      onShowPassage: (anchor) => showPage(anchor.page),
      onPosted: () => reader?.readerDiscussion()?.refresh(),
    });
    discussionBlock.open = true;
    body.append(discussionBlock);
  });
  readerReady.then((reader) => reader.openReader({
    paper, kind: source.kind, sourceId: source.sourceId, identity, mount: layout.host, initialPage: requestedPage() || undefined,
    // A Writer quote link names one highlight; the reader shows it only when it is this account's own.
    initialAnnotation: requestedAnnotation() || undefined,
    // Closing the reader (×) returns to the library; a source switch closes and reopens, so check after it settles.
    onClose: () => setTimeout(() => { if (!reader.isReaderOpen()) location.assign(abstractHref); }, 0),
    onShowComments: (target, commentId) => {
      layout.select("discussion");
      discussionBlock?.dispatchEvent(new CustomEvent("open-community", { detail: { target, commentId } }));
    },
    onFocus: (on) => document.body.classList.toggle("paper-focus", on),
    onOpen: mergeHeader,
    // Members quote a selected passage in a new Discussion comment.
    ...(CONTRIBUTOR_ROLES.includes(identity.role) ? { onDiscussSelection: (anchor) => {
      layout.select("discussion");
      discussionBlock?.dispatchEvent(new CustomEvent("quote-community", { detail: anchor }));
    } } : {}),
    ...(asking ? { onAskSelection: (passage) => { layout.select("ask"); ask?.quote(passage); } } : {}),
    ...(notes ? {
      notesHost: notes.host,
      // Editing a note shows the Notes tab; going to a note's page makes room for the PDF on phones.
      onNotesPanel: (open) => { if (open) layout.select("notes"); else if (layout.isSheet()) layout.closePanel(); },
      onKeepEvidence: (item) => { layout.select("notes"); notes.keep(item); },
    } : {}),
  })).catch((error) => toast(error.message || "The reader could not open.", true));
}

load();
