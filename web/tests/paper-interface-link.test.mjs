import assert from "node:assert/strict";
import { test } from "node:test";
import { paperCommentFromHash, paperIdFromHash, paperInterfaceLink } from "../public/paper-interface-link.js";
const id = "abcdef01-2345-6789-abcd-0123456789ab";

test("paper interface links accept only exact library UUIDs", () => {
  assert.equal(paperIdFromHash(`#paper=${id}`), id);
  assert.equal(paperIdFromHash(`#paper=${id.toUpperCase()}`), id);
  for (const hash of ["", "#guide-details", "#paper=../settings", `#paper=${id}&admin=true`, "#paper=%3Cscript%3E", "#paper=abc"]) assert.equal(paperIdFromHash(hash), null);
  assert.throws(() => paperInterfaceLink({ href: "https://example.com/" }, "../private"));
});

test("a reply link opens the paper's details on that comment", () => {
  const comment = "11111111-2222-4333-8444-555555555555";
  assert.equal(paperIdFromHash(`#paper=${id}&comment=${comment}`), id);
  assert.equal(paperIdFromHash(`#paper=${id}&comment=${comment}&target=slides`), id);
  assert.deepEqual(paperCommentFromHash(`#paper=${id}&comment=${comment}`), { commentId: comment, target: "paper" });
  assert.deepEqual(paperCommentFromHash(`#paper=${id}&comment=${comment.toUpperCase()}&target=slides`), { commentId: comment, target: "slides" });
  assert.equal(paperCommentFromHash(`#paper=${id}`), null);
  for (const hash of [`#paper=${id}&comment=abc`, `#paper=${id}&comment=${comment}&target=admin`, `#paper=${id}&target=slides`]) {
    assert.equal(paperCommentFromHash(hash), null, hash);
    assert.equal(paperIdFromHash(hash), null, hash);
  }
});

test("share URLs contain only an interface reference, no capture data or credentials", () => {
  const result = paperInterfaceLink({ href: "https://alice:secret@paperlib.example/?paperlibCapture=1&title=Private&password=secret#old" }, id);
  assert.equal(result, `https://paperlib.example/#paper=${id}`);
  assert.equal(paperInterfaceLink({ href: "http://localhost:3210/" }, id), `http://localhost:3210/#paper=${id}`);
  assert.throws(() => paperInterfaceLink({ href: "javascript:alert(1)" }, id));
});

test("read links open the reader, optionally at a page", async () => {
  const { readIdFromHash, readPageFromHash, nextPathFromHash } = await import("../public/paper-interface-link.js");
  const id = "4fbf23c1-7db4-4164-a36f-745e4b700eae";
  assert.equal(readIdFromHash(`#read=${id}`), id);
  assert.equal(readPageFromHash(`#read=${id}`), 0);
  assert.equal(readIdFromHash(`#read=${id.toUpperCase()}&page=12`), id);
  assert.equal(readPageFromHash(`#read=${id}&page=12`), 12);
  for (const bad of [`#read=${id}&page=0`, `#read=${id}&page=-1`, `#read=${id}&page=1x`, `#read=${id}&page=123456`, `#read=${id}x`, "#read=not-an-id&page=2", `#paper=${id}`]) {
    assert.equal(readIdFromHash(bad), null, bad);
    assert.equal(readPageFromHash(bad), 0, bad);
  }
  assert.equal(nextPathFromHash(`#next=${encodeURIComponent(`/paper/${id}`)}`), `/paper/${id}`);
  assert.equal(nextPathFromHash("#next=%2Fabs%2F1909.06581v2"), "/abs/1909.06581v2");
  assert.equal(nextPathFromHash("#next=%2Fweekly"), "/weekly");
  const signin = "/api/writing/signin?next=" + encodeURIComponent("/writer/litralib/open?paper=" + id);
  assert.equal(nextPathFromHash("#next=" + encodeURIComponent(signin)), signin);
  for (const bad of ["/api/writing/signin?next=/writer/", "/api/writing/signin?next=x&other=1", "/api/writing/signinX"]) assert.equal(nextPathFromHash("#next=" + encodeURIComponent(bad)), "", bad);
  for (const bad of ["#next=https%3A%2F%2Fevil.example", "#next=%2F%2Fevil.example", "#next=%2Fabs%2F..%2Fapi", "#next=%2Fapi%2Fsession", "#next=%E0%A4%A"]) assert.equal(nextPathFromHash(bad), "", bad);
});

test("Writer quote links carry a source and an annotation without changing older read links", async () => {
  const { readIdFromHash, readPageFromHash, readSourceFromHash, readAnnotationFromHash } = await import("../public/paper-interface-link.js");
  const id = "11111111-2222-4333-8444-555555555555", note = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const hash = `#read=${id}&page=7&source=online:arxiv&annotation=${note.toUpperCase()}`;
  assert.equal(readIdFromHash(hash), id);
  assert.equal(readPageFromHash(hash), 7);
  assert.equal(readSourceFromHash(hash), "online:arxiv");
  assert.equal(readAnnotationFromHash(hash), note);
  assert.equal(readSourceFromHash(`#read=${id}&page=2`), "");
  assert.equal(readAnnotationFromHash(`#read=${id}`), "");
  for (const bad of [`#read=${id}&source=file:/etc/passwd`, `#read=${id}&annotation=x`, `#read=${id}&annotation=${note}&page=2`]) assert.equal(readIdFromHash(bad), null, bad);
});

test("signing in keeps the paper view's page, source and highlight, and nothing else", async () => {
  const { nextPathFromHash } = await import("../public/paper-interface-link.js");
  const id = "11111111-2222-4333-8444-555555555555", note = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const view = `/paper/${id}?view=paper&page=3&source=online%3Aarxiv&annotation=${note}`;
  assert.equal(nextPathFromHash(`#next=${encodeURIComponent(view)}`), view);
  assert.equal(nextPathFromHash(`#next=${encodeURIComponent(`/paper/${id}?view=paper`)}`), `/paper/${id}?view=paper`);
  assert.equal(nextPathFromHash(`#next=${encodeURIComponent(`/paper/${id}?view=paper&page=5&askFigure=3`)}`), `/paper/${id}?view=paper&page=5&askFigure=3`, "Ask about this figure survives sign-in");
  assert.equal(nextPathFromHash(`#next=${encodeURIComponent(`/paper/${id}?view=paper&askFigure=0`)}`), "");
  for (const bad of [`/paper/${id}?view=paper&next=//evil.example`, `/paper/${id}?view=paper&source=javascript:x`, `/paper/${id}?x=1`]) assert.equal(nextPathFromHash(`#next=${encodeURIComponent(bad)}`), "", bad);
});

test("paper view links name only a valid page, source and highlight", async () => {
  const { paperViewHref, requestedSource, requestedAnnotation, requestedAskFigure } = await import("../public/paper-view.js");
  const id = "11111111-2222-4333-8444-555555555555", note = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  assert.equal(paperViewHref(id), `/paper/${id}?view=paper`);
  assert.equal(paperViewHref(id, 4, { source: "online:arxiv", annotation: note }), `/paper/${id}?view=paper&page=4&source=online%3Aarxiv&annotation=${note}`);
  assert.equal(paperViewHref(id, 0, { source: "file:/x", annotation: "x" }), `/paper/${id}?view=paper`);
  assert.equal(requestedSource("?source=online%3Aarxiv"), "online:arxiv");
  assert.equal(requestedSource("?source=../x"), "");
  assert.equal(requestedAnnotation(`?annotation=${note.toUpperCase()}`), note);
  assert.equal(paperViewHref(id, 5, { askFigure: 3 }), `/paper/${id}?view=paper&page=5&askFigure=3`);
  assert.equal(paperViewHref(id, 5, { askFigure: 0 }), `/paper/${id}?view=paper&page=5`);
  assert.equal(requestedAskFigure("?askFigure=12"), 12);
  for (const bad of ["?askFigure=0", "?askFigure=x", "?askFigure=100", ""]) assert.equal(requestedAskFigure(bad), 0, bad);
});
