import { NoAsrProviderError, transcribeUrlWithAsr } from "./asr.js";
import { fetchBilibiliTranscript } from "./bilibili.js";
import { formatReadableTranscript } from "./format.js";
import { applySpeakerHeuristics } from "./speaker.js";
import { fetchYouTubeTranscript } from "./youtube.js";

export async function extractTranscript(url, options = {}) {
  const transcribeMode = options.transcribeMode ?? "auto";
  const preferAsr = transcribeMode === "always";
  const allowAsrFallback = transcribeMode !== "never";

  let subtitleError = null;
  let raw = null;

  if (!preferAsr) {
    try {
      raw = await extractSubtitleTranscript(url, options);
    } catch (error) {
      subtitleError = error;
    }
  }

  if (!raw && !allowAsrFallback) {
    throw subtitleError ?? new Error("Transcript extraction failed");
  }

  if (!raw) {
    const fallbackNotes = [];
    if (subtitleError instanceof Error) {
      fallbackNotes.push(`Subtitle path failed: ${subtitleError.message}`);
    }
    try {
      raw = await transcribeUrlWithAsr(url, {
        fetchImpl: options.fetchImpl ?? fetch,
        logger: options.logger ?? null,
        language: options.language,
        keepAudio: options.keepAudio ?? false,
        asrProvider: options.asrProvider ?? "auto",
        diarization: options.diarization ?? "on",
        minSpeakers: options.minSpeakers ?? null,
        maxSpeakers: options.maxSpeakers ?? null,
        env: options.env ?? process.env,
        downloadAudioImpl: options.downloadAudioImpl,
        probeWhisperxImpl: options.probeWhisperxImpl,
      });
      raw.diagnostics = {
        ...raw.diagnostics,
        notes: [...fallbackNotes, ...(raw.diagnostics?.notes ?? [])],
      };
    } catch (error) {
      if (subtitleError && error instanceof NoAsrProviderError) {
        throw subtitleError;
      }
      throw error;
    }
  }

  if (options.diarization === "off" && Array.isArray(raw.segments)) {
    raw = {
      ...raw,
      segments: raw.segments.map((segment) => ({ ...segment, speaker: null })),
      speakers: [],
    };
  }

  if (raw.diagnostics?.strategy === "assemblyai-diarization" || raw.diagnostics?.strategy === "soniox-diarization") {
    return raw;
  }

  const speakerResult = applySpeakerHeuristics(raw.segments, {
    mode: options.speakerMode ?? "auto",
  });

  return {
    ...raw,
    segments: speakerResult.segments,
    speakers: speakerResult.speakers,
  };
}

async function extractSubtitleTranscript(url, options = {}) {
  const parsed = new URL(url);
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "youtu.be" || hostname.endsWith("youtube.com")) {
    return fetchYouTubeTranscript(url, options);
  }
  if (hostname.endsWith("bilibili.com")) {
    return fetchBilibiliTranscript(url, options);
  }
  throw new Error(`Unsupported host: ${hostname}`);
}

export function formatTranscript(result, options = {}) {
  if (options.json) {
    return JSON.stringify(result, null, 2);
  }
  return formatReadableTranscript(result, {
    timestamps: options.timestamps !== false,
  });
}
