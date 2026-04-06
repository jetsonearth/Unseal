import { readFile } from "node:fs/promises";
import path from "node:path";

const DEFAULT_BASE_URL = "https://api.soniox.com/v1";

export async function transcribeWithSoniox(
  filePath,
  {
    apiKey = process.env.SONIOX_API_KEY ?? "",
    fetchImpl = fetch,
    logger = null,
    language = null,
  } = {},
) {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error("Missing SONIOX_API_KEY for ASR fallback");
  }

  const baseUrl = process.env.UNSEAL_SONIOX_BASE_URL?.trim() || DEFAULT_BASE_URL;

  logger?.("Soniox: uploading audio");
  const fileId = await uploadFile(filePath, { apiKey: trimmedKey, fetchImpl, baseUrl });

  logger?.("Soniox: creating transcription");
  const transcriptionId = await createTranscription(fileId, {
    apiKey: trimmedKey,
    fetchImpl,
    baseUrl,
    language,
  });

  logger?.("Soniox: waiting for transcription");
  const result = await pollTranscription(transcriptionId, {
    apiKey: trimmedKey,
    fetchImpl,
    baseUrl,
    logger,
  });

  return normalizeTranscript(result);
}

async function uploadFile(filePath, { apiKey, fetchImpl, baseUrl }) {
  const fileBuffer = await readFile(filePath);
  const filename = path.basename(filePath);
  const blob = new Blob([fileBuffer], { type: "application/octet-stream" });
  const form = new FormData();
  form.append("file", blob, filename);

  const response = await fetchImpl(`${baseUrl}/files`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Soniox file upload failed (${response.status}): ${text}`);
  }

  const payload = await response.json();
  const fileId = payload?.id ?? payload?.file_id;
  if (!fileId) {
    throw new Error("Soniox upload response did not include file id");
  }
  return fileId;
}

async function createTranscription(fileId, { apiKey, fetchImpl, baseUrl, language }) {
  const body = {
    model: "stt-async-preview",
    file_id: fileId,
    enable_speaker_diarization: true,
    ...(language ? { language_hints: normalizeSonioxLanguageHints(language) } : {}),
  };

  const response = await fetchImpl(`${baseUrl}/transcriptions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Soniox transcription creation failed (${response.status}): ${text}`);
  }

  const payload = await response.json();
  if (!payload?.id) {
    throw new Error("Soniox transcription response did not include id");
  }
  return payload.id;
}

function normalizeSonioxLanguageHints(language) {
  const langs = Array.isArray(language) ? language : [language];
  return langs
    .map((lang) => {
      if (typeof lang !== "string") return null;
      const normalized = lang.trim().toLowerCase().replace(/_/g, "-");
      if (!normalized) return null;
      const base = normalized.split("-")[0];
      return base.length >= 2 ? base : null;
    })
    .filter(Boolean);
}

async function pollTranscription(
  transcriptionId,
  { apiKey, fetchImpl, baseUrl, logger, intervalMs = 3000, timeoutMs = 15 * 60 * 1000 },
) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = null;

  while (Date.now() < deadline) {
    const response = await fetchImpl(`${baseUrl}/transcriptions/${transcriptionId}`, {
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`Soniox polling failed (${response.status})`);
    }

    const payload = await response.json();
    const status = payload?.status ?? "unknown";
    if (status !== lastStatus) {
      logger?.(`Soniox: status ${status}`);
      lastStatus = status;
    }
    if (status === "completed") {
      return payload;
    }
    if (status === "error" || status === "failed") {
      throw new Error(
        `Soniox transcription failed: ${payload?.error ?? "unknown error"}`,
      );
    }

    await sleep(intervalMs);
  }

  throw new Error("Soniox transcription timed out");
}

function normalizeTranscript(payload) {
  const tokens = Array.isArray(payload?.tokens) ? payload.tokens : [];

  // Group consecutive tokens by speaker into segments
  const segments = [];
  let current = null;

  for (const token of tokens) {
    const text = typeof token.text === "string" ? token.text : "";
    if (!text.trim()) continue;

    const speaker = token.speaker ? `Speaker ${token.speaker}` : null;
    const startMs = Number.isFinite(token.start_ms) ? token.start_ms : 0;
    const endMs = Number.isFinite(token.end_ms) ? token.end_ms : null;

    if (current && current.speaker === speaker) {
      current.text += text;
      current.endMs = endMs ?? current.endMs;
    } else {
      if (current) segments.push(current);
      current = { startMs, endMs, text, speaker };
    }
  }
  if (current) segments.push(current);

  // Trim segment text
  for (const segment of segments) {
    segment.text = segment.text.trim();
  }

  const transcriptText = segments.map((s) => s.text).join("\n").trim();
  if (!transcriptText) {
    throw new Error("Soniox returned an empty transcript");
  }

  return {
    transcript: transcriptText,
    segments,
    speakers: Array.from(
      new Set(segments.map((s) => s.speaker).filter(Boolean)),
    ),
    language: payload?.language ?? null,
    metadata: {
      transcriptionId: payload?.id ?? null,
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
