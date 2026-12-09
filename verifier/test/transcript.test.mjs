// A saved transcript verifies with no server, and any change to it is refused.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { makeTranscript, verifyTranscript } from "../transcript.js";

const vectors = JSON.parse(await readFile(new URL("../../vectors.json", import.meta.url), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const transcript = () => clone(makeTranscript(vectors.binding, vectors.events, vectors.speeches));

test("a saved transcript verifies offline", async () => {
  const result = await verifyTranscript(transcript());
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.answers.length, vectors.speeches.length);
});

test("a changed answer, a changed event or a dropped event is refused", async () => {
  const changedText = transcript();
  changedText.answers[1].text += ".";
  assert.equal((await verifyTranscript(changedText)).ok, false);

  const changedEvent = transcript();
  changedEvent.events[2].canonical = changedEvent.events[2].canonical.replace("lab_desk", "lab_desc");
  assert.equal((await verifyTranscript(changedEvent)).ok, false);

  const dropped = transcript();
  dropped.events.splice(2, 1);
  assert.equal((await verifyTranscript(dropped)).ok, false);

  const otherBinding = transcript();
  otherBinding.binding.principal = "trade";
  assert.equal((await verifyTranscript(otherBinding)).ok, false);
});

test("the transcript keeps only the events up to the last answer", () => {
  const t = makeTranscript(vectors.binding, vectors.events, vectors.speeches.slice(0, 2));
  assert.equal(t.events.length, vectors.speeches[1].envelope.seq);
});
