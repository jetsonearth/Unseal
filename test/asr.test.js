import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveAsrProviderCandidates } from "../src/asr.js";
import { extractTranscript } from "../src/index.js";

test("transcribes with AssemblyAI when --transcribe always is used", async () => {
  const tempFile = path.join(os.tmpdir(), `unseal-test-audio-${Date.now()}.mp3`);
  await writeFile(tempFile, Buffer.from("fake-audio"));

  const downloadAudioImpl = async () => ({
    filePath: tempFile,
    metadata: {
      title: "ASR Title",
      durationSeconds: 12,
    },
    cleanup: async () => {},
  });

  const fetchImpl = async (url, init = {}) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.endsWith("/upload")) {
      assert.equal(init.method, "POST");
      return Response.json({ upload_url: "https://upload.example/audio" });
    }
    if (target.endsWith("/transcript")) {
      const body = JSON.parse(init.body);
      assert.equal(body.audio_url, "https://upload.example/audio");
      assert.equal(body.speaker_labels, true);
      return Response.json({ id: "tr_123" });
    }
    if (target.endsWith("/transcript/tr_123")) {
      return Response.json({
        id: "tr_123",
        status: "completed",
        language_code: "en",
        text: "Hello there\nHow are you",
        audio_duration: 2200,
        confidence: 0.94,
        utterances: [
          { speaker: "A", start: 0, end: 1000, text: "Hello there" },
          { speaker: "B", start: 1200, end: 2200, text: "How are you" },
        ],
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  const originalKey = process.env.ASSEMBLYAI_API_KEY;
  process.env.ASSEMBLYAI_API_KEY = "test-key";
  try {
    const result = await extractTranscript("https://www.youtube.com/watch?v=abcdefghijk", {
      transcribeMode: "always",
      asrProvider: "assemblyai",
      fetchImpl,
      downloadAudioImpl,
      logger: () => {},
    });

    assert.equal(result.diagnostics.strategy, "assemblyai-diarization");
    assert.equal(result.title, "ASR Title");
    assert.deepEqual(result.speakers, ["Speaker A", "Speaker B"]);
    assert.equal(result.segments[0].speaker, "Speaker A");
    assert.equal(result.segments[1].speaker, "Speaker B");
  } finally {
    process.env.ASSEMBLYAI_API_KEY = originalKey;
  }
});

test("falls back to ASR when subtitle extraction fails in auto mode", async () => {
  const tempFile = path.join(os.tmpdir(), `unseal-test-audio-${Date.now()}-2.mp3`);
  await writeFile(tempFile, Buffer.from("fake-audio"));

  const fetchImpl = async (url) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.startsWith("https://www.bilibili.com/video/")) {
      return new Response(
        '<!doctype html><html><head><title>No Subs_哔哩哔哩_bilibili</title><script>window.__INITIAL_STATE__={"videoData":{"title":"No Subs","bvid":"BV1ab411c7mD","pages":[{"cid":123,"page":1}],"subtitle":{"allow_submit":false,"list":[]}}};</script><script>window.__playinfo__={"data":{"subtitle":{"subtitles":[]}}};</script></head><body></body></html>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    if (target.includes("/x/player/v2")) {
      return Response.json({ code: 0, data: { subtitle: { subtitles: [] } } });
    }
    if (target.endsWith("/upload")) {
      return Response.json({ upload_url: "https://upload.example/audio" });
    }
    if (target.endsWith("/transcript")) {
      return Response.json({ id: "tr_456" });
    }
    if (target.endsWith("/transcript/tr_456")) {
      return Response.json({
        id: "tr_456",
        status: "completed",
        language_code: "en",
        text: "Recovered by ASR",
        utterances: [{ speaker: "A", start: 0, end: 1000, text: "Recovered by ASR" }],
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  const downloadAudioImpl = async () => ({
    filePath: tempFile,
    metadata: { title: "Recovered by ASR", durationSeconds: 5 },
    cleanup: async () => {},
  });

  const originalKey = process.env.ASSEMBLYAI_API_KEY;
  process.env.ASSEMBLYAI_API_KEY = "test-key";
  try {
    const result = await extractTranscript("https://www.bilibili.com/video/BV1ab411c7mD", {
      transcribeMode: "auto",
      asrProvider: "assemblyai",
      fetchImpl,
      downloadAudioImpl,
      logger: () => {},
    });

    assert.equal(result.diagnostics.strategy, "assemblyai-diarization");
    assert.match(result.diagnostics.notes[0], /Subtitle path failed/i);
    assert.equal(result.transcript, "Recovered by ASR");
  } finally {
    process.env.ASSEMBLYAI_API_KEY = originalKey;
  }
});

test("prefers WhisperX before AssemblyAI in auto mode when both are available", async () => {
  const providers = await resolveAsrProviderCandidates({
    asrProvider: "auto",
    diarization: "on",
    env: {
      ASSEMBLYAI_API_KEY: "test-key",
      HF_TOKEN: "hf-test",
    },
    probeWhisperxImpl: async () => ({
      available: true,
      supportsDiarization: true,
    }),
  });

  assert.deepEqual(
    providers.map((provider) => provider.name),
    ["whisperx", "assemblyai"],
  );
});
