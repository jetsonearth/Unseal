import test from "node:test";
import assert from "node:assert/strict";
import { applySpeakerHeuristics } from "../src/speaker.js";

test("extracts explicit speaker labels", () => {
  const input = [
    { startMs: 0, endMs: 1000, text: "Host: Welcome back" },
    { startMs: 1000, endMs: 2000, text: "Guest: Thanks for having me" },
    { startMs: 2000, endMs: 3000, text: "No explicit label here" },
  ];

  const result = applySpeakerHeuristics(input);

  assert.deepEqual(result.speakers, ["Host", "Guest"]);
  assert.equal(result.segments[0].speaker, "Host");
  assert.equal(result.segments[0].text, "Welcome back");
  assert.equal(result.segments[2].speaker, null);
});

test("does not treat lowercase prose as a speaker label", () => {
  const input = [{ startMs: 0, endMs: 1000, text: "called Pattern Breakers: this is the opener" }];
  const result = applySpeakerHeuristics(input);
  assert.equal(result.segments[0].speaker, null);
  assert.equal(result.segments[0].text, "called Pattern Breakers: this is the opener");
});
