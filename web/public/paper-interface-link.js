const PAPER_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// "#paper=<id>" opens the paper's details; a reply link adds "&comment=<id>" (and "&target=slides" for a
// comment on its slides), opening the discussion at that comment.
const PAPER_LINK = /^#paper=([^&]*)(?:&comment=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(&target=slides)?)?$/i;
export function paperIdFromHash(hash = "") {
  const match = String(hash).match(PAPER_LINK);
  return match && PAPER_ID.test(match[1]) ? match[1].toLowerCase() : null;
}
export function paperCommentFromHash(hash = "") {
  const match = paperIdFromHash(hash) ? String(hash).match(PAPER_LINK) : null;
  return match?.[2] ? { commentId: match[2].toLowerCase(), target: match[3] ? "slides" : "paper" } : null;
}

// "#read=<id>" opens the paper in the in-app reader (used by the paper page's Read paper button);
// "#read=<id>&page=<n>" opens it at a page (the overview's page markers).
// Writer quote links add "&source=<pdf|online:…>" and "&annotation=<id>" (focused only when it is the viewer's own).
const READ_LINK = /^#read=([a-f0-9-]{36})(?:&page=([1-9]\d{0,4}))?(?:&source=(pdf|online:[a-z0-9-]{1,40}))?(?:&annotation=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?$/i;
export function readIdFromHash(hash = "") {
  const match = String(hash).match(READ_LINK);
  return match && PAPER_ID.test(match[1]) ? match[1].toLowerCase() : null;
}
export function readPageFromHash(hash = "") {
  const match = readIdFromHash(hash) ? String(hash).match(READ_LINK) : null;
  return match?.[2] ? Number(match[2]) : 0;
}
export function readSourceFromHash(hash = "") {
  const match = readIdFromHash(hash) ? String(hash).match(READ_LINK) : null;
  return match?.[3] ? match[3].toLowerCase() : "";
}
export function readAnnotationFromHash(hash = "") {
  const match = readIdFromHash(hash) ? String(hash).match(READ_LINK) : null;
  return match?.[4] ? match[4].toLowerCase() : "";
}

// The member-only destination to reopen after signing in.
export function nextPathFromHash(hash = "") {
  if (!hash.startsWith("#next=")) return "";
  let value = "";
  try { value = decodeURIComponent(hash.slice(6)); } catch { return ""; }
  if (value === "/weekly" || /^\/magazine(?:\/\d{4}-(?:0[1-9]|1[0-2])(?:\/index)?)?$/.test(value)) return value;
  if (value === "/projects" || /^\/projects\/[a-f0-9-]{36}\/?(?:\?topic=[a-f0-9-]{36})?$/i.test(value)) return value;
  // Writer sign-in after signing in to the library; the server checks `next` again.
  if (/^\/api\/writing\/signin\?next=[A-Za-z0-9%._~-]{1,900}$/.test(value)) return value;
  // The paper view keeps its page, source, highlight and asked-about figure (a Writer quote link or "Ask about this
  // figure" opened while signed out).
  if (/^\/paper\/[a-f0-9-]{36}\?view=paper(?:&page=[1-9]\d{0,4})?(?:&source=(?:pdf|online%3A[a-z0-9-]{1,40}))?(?:&annotation=[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?(?:&askFigure=[1-9]\d?)?$/i.test(value)) return value;
  return /^\/paper\/[a-f0-9-]{36}$/i.test(value) || /^\/abs\/[A-Za-z0-9._\/-]{4,120}$/.test(value) && !value.includes("..") && !value.includes("//") ? value : "";
}

export function paperInterfaceLink(location, id) {
  if (!PAPER_ID.test(id)) throw new Error("Invalid paper link.");
  const url = new URL(location.href);
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("Invalid website address.");
  // A library reference, not a bearer token: no credentials, capture data or filters.
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = `paper=${id.toLowerCase()}`;
  return url.href;
}
