// Handing several tagged comments to the Agent at once (Writer's comment batch): the library's two modes.
import test from "node:test";
import assert from "node:assert/strict";
import { toolsFor, agentSystemPrompt } from "../src/pi-agent-worker.mjs";
import { WRITER_AGENT_FEATURES, WRITER_AGENT_MODES, agentResult } from "../src/writer-agent.mjs";

test("comment-batch: the feature and both modes are offered", () => {
  assert.ok(WRITER_AGENT_FEATURES.includes("comment-batch"));
  assert.deepEqual([...WRITER_AGENT_MODES].sort(), ["ask", "batch", "edit", "fix", "questions"]);
});

test("comment-batch: batch edits like edit; questions only reads, like ask", () => {
  assert.deepEqual(toolsFor("batch"), toolsFor("edit"));
  assert.deepEqual(toolsFor("questions"), toolsFor("ask"));
  assert.throws(() => toolsFor("shout"));
});

test("comment-batch: the prompts ask for one [[Tn]] reply per thread; questions change nothing", () => {
  for (const mode of ["batch", "questions"]) assert.match(agentSystemPrompt({ mode }), /\[\[T<n>\]\]/);
  assert.match(agentSystemPrompt({ mode: "questions" }), /Clear, nothing to ask/);
  assert.match(agentSystemPrompt({ mode: "questions" }), /cannot change files/);
  assert.doesNotMatch(agentSystemPrompt({ mode: "edit" }), /\[\[T/);
});

test("comment-batch: a questions result carries no files", () => {
  const sent = { "main.tex": "old" };
  assert.deepEqual(agentResult({ files: { "main.tex": "new" }, answer: "[[T1]] Why?" }, sent, { mode: "questions" }).files, {});
  assert.deepEqual(agentResult({ files: { "main.tex": "new" }, answer: "[[T1]] Done" }, sent, { mode: "batch" }).files, { "main.tex": "new" });
});
