import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWhisperxTranscript } from "../src/whisperx.js";

test("normalizes WhisperX transcript payloads", () => {
  const result = normalizeWhisperxTranscript({
    text: "Hello there\nGeneral Kenobi",
    language: "en",
    metadata: {
      model: "small",
      device: "cpu",
      aligned: true,
      diarized: true,
    },
    segments: [
      {
        startMs: 0,
        endMs: 1250,
        text: "Hello there",
        speaker: "SPEAKER_00",
      },
      {
        startMs: 1300,
        endMs: 2500,
        text: "General Kenobi",
        speaker: "SPEAKER_01",
      },
    ],
  });

  assert.equal(result.language, "en");
  assert.deepEqual(result.speakers, ["SPEAKER_00", "SPEAKER_01"]);
  assert.equal(result.metadata.aligned, true);
  assert.equal(result.segments[1].speaker, "SPEAKER_01");
});
