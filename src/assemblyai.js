import { createReadStream } from "node:fs";

const DEFAULT_BASE_URL = "https://api.assemblyai.com/v2";

export async function transcribeWithAssemblyAi(
  filePath,
  {
    apiKey = process.env.ASSEMBLYAI_API_KEY ?? "",
    fetchImpl = fetch,
    logger = null,
    language = null,
  } = {},
) {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error("Missing ASSEMBLYAI_API_KEY for ASR fallback");
  }

  const baseUrl = process.env.DIALOG_ASSEMBLYAI_BASE_URL?.trim() || DEFAULT_BASE_URL;
  logger?.("AssemblyAI: uploading audio");
  const uploadUrl = await uploadAudio(filePath, { apiKey: trimmedKey, fetchImpl, baseUrl });

  logger?.("AssemblyAI: creating transcript job");
  const transcriptId = await createTranscript(uploadUrl, {
    apiKey: trimmedKey,
    fetchImpl,
    baseUrl,
    language,
  });

  logger?.("AssemblyAI: waiting for transcription");
  const transcript = await pollTranscript(transcriptId, {
    apiKey: trimmedKey,
    fetchImpl,
    baseUrl,
    logger,
  });

  return normalizeTranscript(transcript);
}

async function uploadAudio(filePath, { apiKey, fetchImpl, baseUrl }) {
  const response = await fetchImpl(`${baseUrl}/upload`, {
    method: "POST",
    headers: {
      authorization: apiKey,
      "content-type": "application/octet-stream",
    },
    body: createReadStream(filePath),
    duplex: "half",
  });

  if (!response.ok) {
    throw new Error(`AssemblyAI upload failed (${response.status})`);
  }

  const payload = await response.json();
  if (typeof payload?.upload_url !== "string" || !payload.upload_url) {
    throw new Error("AssemblyAI upload response did not include upload_url");
  }
  return payload.upload_url;
}

async function createTranscript(uploadUrl, { apiKey, fetchImpl, baseUrl, language }) {
  const normalizedLanguage = normalizeAssemblyAiLanguage(language);
  const body = {
    audio_url: uploadUrl,
    speaker_labels: true,
    punctuate: true,
    format_text: true,
    ...(normalizedLanguage ? { language_code: normalizedLanguage } : {}),
  };

  const response = await fetchImpl(`${baseUrl}/transcript`, {
    method: "POST",
    headers: {
      authorization: apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`AssemblyAI transcript creation failed (${response.status}): ${text}`);
  }

  const payload = await response.json();
  if (typeof payload?.id !== "string" || !payload.id) {
    throw new Error("AssemblyAI transcript response did not include id");
  }
  return payload.id;
}

function normalizeAssemblyAiLanguage(language) {
  if (Array.isArray(language)) return null;
  if (typeof language !== "string") return null;
  const lang = language;
  const normalized = lang.trim().toLowerCase();
  if (!normalized) return null;
  const aliases = {
    "en-us": "en",
    "en_us": "en",
    "zh-cn": "zh",
    "zh_hans": "zh",
    "zh-hans": "zh",
    "zh-hant": "zh",
    "zh_hant": "zh",
  };
  if (aliases[normalized]) return aliases[normalized];
  return /^[a-z]{2,3}$/.test(normalized) ? normalized : null;
}

async function pollTranscript(
  transcriptId,
  { apiKey, fetchImpl, baseUrl, logger, intervalMs = 3000, timeoutMs = 15 * 60 * 1000 },
) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = null;

  while (Date.now() < deadline) {
    const response = await fetchImpl(`${baseUrl}/transcript/${transcriptId}`, {
      headers: {
        authorization: apiKey,
        accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`AssemblyAI polling failed (${response.status})`);
    }

    const payload = await response.json();
    const status = typeof payload?.status === "string" ? payload.status : "unknown";
    if (status !== lastStatus) {
      logger?.(`AssemblyAI: status ${status}`);
      lastStatus = status;
    }
    if (status === "completed") {
      return payload;
    }
    if (status === "error") {
      throw new Error(
        `AssemblyAI transcription failed: ${typeof payload?.error === "string" ? payload.error : "unknown error"}`,
      );
    }

    await sleep(intervalMs);
  }

  throw new Error("AssemblyAI transcription timed out");
}

function normalizeTranscript(payload) {
  const utterances = Array.isArray(payload?.utterances) ? payload.utterances : [];
  const segments = utterances
    .map((utterance) => {
      const text = typeof utterance?.text === "string" ? utterance.text.trim() : "";
      if (!text) return null;
      const speakerRaw =
        typeof utterance?.speaker === "string" || typeof utterance?.speaker === "number"
          ? String(utterance.speaker)
          : null;
      return {
        startMs: Number.isFinite(utterance?.start) ? utterance.start : 0,
        endMs: Number.isFinite(utterance?.end) ? utterance.end : null,
        text,
        speaker: speakerRaw ? `Speaker ${speakerRaw}` : null,
      };
    })
    .filter(Boolean);

  const transcriptText =
    typeof payload?.text === "string" && payload.text.trim()
      ? payload.text.trim()
      : segments.map((segment) => segment.text).join("\n").trim();

  if (!transcriptText) {
    throw new Error("AssemblyAI returned an empty transcript");
  }

  return {
    transcript: transcriptText,
    segments,
    speakers: Array.from(
      new Set(segments.map((segment) => segment.speaker).filter((speaker) => Boolean(speaker))),
    ),
    language: typeof payload?.language_code === "string" ? payload.language_code : null,
    metadata: {
      transcriptId: typeof payload?.id === "string" ? payload.id : null,
      audioDurationSeconds:
        typeof payload?.audio_duration === "number" && Number.isFinite(payload.audio_duration)
          ? payload.audio_duration / 1000
          : null,
      confidence:
        typeof payload?.confidence === "number" && Number.isFinite(payload.confidence)
          ? payload.confidence
          : null,
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
