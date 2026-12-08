import assert from "node:assert/strict";
import { test } from "node:test";
import { openReviewPaperUrl, isChallengeTitle } from "../public/openreview-links.js";
import { readBrowserCapture } from "../public/browser-capture.js";
import { openReviewMetadata, scrapePaperUrl } from "../src/link-metadata.mjs";
const resolver = async () => [{ address: "8.8.8.8", family: 4 }];
const note = { id: "OiWyf1BNtC", forum: "OiWyf1BNtC", cdate: Date.UTC(2025, 8, 1), content: { title: { value: "Realtime Video Frame Interpolation using One-Step Diffusion Sampling" }, authors: { value: ["Yongrui Ma", "Shijie Zhao"] }, venue: { value: "ICLR 2026" }, venueid: { value: "ICLR.cc/2026/Conference" }, abstract: { value: "Evidence. Code: https://github.com/Mayongrui/RDVFI" } } };

test("OpenReview forum, PDF and challenge links canonicalize safely; captured challenges cannot become titles", () => {
  const canonical = "https://openreview.net/forum?id=OiWyf1BNtC";
  for (const url of [canonical, "https://openreview.net/pdf?id=OiWyf1BNtC", "https://openreview.net/challenge?redirect=%2Fforum%3Fid%3DOiWyf1BNtC", "https://openreview.net/challenge?redirect=https%3A%2F%2Fapi2.openreview.net%2Fnotes%3Fid%3DOiWyf1BNtC"]) assert.equal(openReviewPaperUrl(url), canonical);
  for (const url of ["https://openreview.net/challenge?redirect=http://127.0.0.1/forum?id=a", "https://evil.openreview.net/forum?id=a", "https://openreview.net/challenge?redirect=https://evil.example/forum?id=a", "https://openreview.net/forum?id=../../secret"]) assert.equal(openReviewPaperUrl(url), "");
  assert.equal(isChallengeTitle("Verifying your browser | OpenReview"), true);
  const params = new URLSearchParams({ paperlibCapture: "1", title: "Verifying your browser | OpenReview", url: "https://openreview.net/challenge?redirect=%2Fforum%3Fid%3DOiWyf1BNtC" });
  const capture = readBrowserCapture(`?${params}`); assert.equal(capture.title, ""); assert.equal(capture.url, canonical);
});

test("OpenReview v2 maps real submission fields, venue year and authors; v1 and unpublished notes are supported", () => {
  const metadata = openReviewMetadata(note);
  assert.equal(metadata.year, "2026"); assert.equal(metadata.type, "inproceedings"); assert.equal(metadata.authors, "Yongrui Ma and Shijie Zhao");
  assert.deepEqual(metadata.githubUrls, ["https://github.com/Mayongrui/RDVFI"]);
  const old = openReviewMetadata({ id: "oldPaper", cdate: Date.UTC(2019, 0, 1), invitation: "ICLR.cc/2019/Conference/-/Blind_Submission", content: { title: "Old paper", authors: ["Ada Lovelace"], venue: "ICLR 2019" } });
  assert.equal(old.year, "2019"); assert.equal(old.authors, "Ada Lovelace");
  const pending = openReviewMetadata({ ...note, content: { ...note.content, venue: { value: "Submitted to ICLR 2026" } } });
  assert.equal(pending.type, "preprint"); assert.equal(pending.journal, undefined);
  assert.throws(() => openReviewMetadata({ ...note, content: { title: { readers: ["private"] } } }), /No public submission/);
});

test("OpenReview public API lookup falls back to v1 and resolves review links to their submission", async () => {
  const calls = [];
  const result = await scrapePaperUrl("https://openreview.net/pdf?id=reviewNote", { resolver, fetcher: async url => {
    calls.push(url.href);
    if (url.hostname === "api2.openreview.net") return new Response("{}", { status: 404 });
    return Response.json({ notes: [url.searchParams.get("id") === "reviewNote" ? { id: "reviewNote", replyto: note.id, forum: note.id } : note] });
  } });
  assert.equal(result.title, note.content.title.value);
  assert.equal(result.url, "https://openreview.net/forum?id=OiWyf1BNtC"); assert.equal(calls.length, 3);
});

test("OpenReview verification and generic challenge pages fail without importing fake metadata", async () => {
  await assert.rejects(scrapePaperUrl("https://openreview.net/forum?id=OiWyf1BNtC", { resolver, fetcher: async () => Response.json({ name: "ChallengeRequiredError" }, { status: 403 }) }), error => error.code === "PAPER_ACCESS_BLOCKED");
  await assert.rejects(scrapePaperUrl("https://public.example/paper", { resolver, fetcher: async () => new Response("<title>Verifying your browser | OpenReview</title>", { headers: { "Content-Type": "text/html" } }) }), error => error.code === "PAPER_ACCESS_BLOCKED");
  await assert.rejects(scrapePaperUrl("https://openreview.net/forum?id=OiWyf1BNtC", { resolver: async () => [{ address: "127.0.0.1", family: 4 }] }), error => error.code === "PRIVATE_URL_BLOCKED");
});
