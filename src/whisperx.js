import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJson } from "./utils.js";
import { runCommand } from "./process.js";

const PROBE_SCRIPT = `
import importlib.util
import json
import os

def has_module(name):
    try:
        return importlib.util.find_spec(name) is not None
    except ModuleNotFoundError:
        return False

payload = {
    "whisperx": has_module("whisperx"),
    "torch": has_module("torch"),
    "pyannote_audio": has_module("pyannote.audio"),
    "hf_token": bool((os.environ.get("HF_TOKEN") or "").strip() or (os.environ.get("HUGGINGFACE_HUB_TOKEN") or "").strip()),
}
print(json.dumps(payload))
`.trim();

const WHISPERX_RUNNER_PATH = fileURLToPath(new URL("../scripts/whisperx_runner.py", import.meta.url));

function resolvePythonPath(env = process.env) {
  return env.DIALOG_PYTHON_PATH?.trim() || "python3";
}

export async function detectWhisperxSupport(
  { env = process.env, pythonPath = resolvePythonPath(env), runCommandImpl = runCommand } = {},
) {
  try {
    const { stdout } = await runCommandImpl(pythonPath, ["-c", PROBE_SCRIPT], { env });
    const payload = parseJson(stdout.trim(), null);
    if (!payload) {
      return {
        available: false,
        supportsDiarization: false,
        reason: "Could not parse WhisperX probe output",
      };
    }

    const available = Boolean(payload.whisperx && payload.torch);
    const supportsDiarization = Boolean(available && payload.pyannote_audio && payload.hf_token);

    return {
      available,
      supportsDiarization,
      reason: available ? null : "Install whisperx and torch in the Python runtime used by unseal",
    };
  } catch (error) {
    return {
      available: false,
      supportsDiarization: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function transcribeWithWhisperx(
  filePath,
  {
    env = process.env,
    pythonPath = resolvePythonPath(env),
    runCommandImpl = runCommand,
    logger = null,
    language = null,
    diarization = "on",
    minSpeakers = null,
    maxSpeakers = null,
  } = {},
) {
  const tempDir = await mkdtemp(path.join(tmpdir(), "unseal-whisperx-"));
  const outputPath = path.join(tempDir, "transcript.json");
  const args = [WHISPERX_RUNNER_PATH, "--audio", filePath, "--output", outputPath];

  const model = env.DIALOG_WHISPERX_MODEL?.trim();
  const device = env.DIALOG_WHISPERX_DEVICE?.trim();
  const computeType = env.DIALOG_WHISPERX_COMPUTE_TYPE?.trim();
  const batchSize = env.DIALOG_WHISPERX_BATCH_SIZE?.trim();

  if (model) args.push("--model", model);
  if (device) args.push("--device", device);
  if (computeType) args.push("--compute-type", computeType);
  if (batchSize) args.push("--batch-size", batchSize);
  if (language?.trim()) args.push("--language", language.trim());
  if (diarization !== "off") args.push("--diarize");
  if (Number.isFinite(minSpeakers)) args.push("--min-speakers", String(minSpeakers));
  if (Number.isFinite(maxSpeakers)) args.push("--max-speakers", String(maxSpeakers));

  try {
    await runCommandImpl(pythonPath, args, {
      env,
      onStderrLine: logger ? (line) => logger(`whisperx: ${line}`) : null,
    });

    const payload = parseJson(await readFile(outputPath, "utf8"), null);
    if (!payload) {
      throw new Error("WhisperX runner produced invalid JSON output");
    }
    return normalizeWhisperxTranscript(payload);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export function normalizeWhisperxTranscript(payload) {
  const rawSegments = Array.isArray(payload?.segments) ? payload.segments : [];
  const segments = rawSegments
    .map((segment) => {
      const text = String(segment?.text ?? "").trim();
      if (!text) return null;

      const startMs = normalizeTimestamp(segment?.startMs, segment?.start, true);
      const endMs = normalizeTimestamp(segment?.endMs, segment?.end, true);
      const speaker = normalizeSpeaker(segment?.speaker);

      return {
        startMs: startMs ?? 0,
        endMs,
        text,
        speaker,
      };
    })
    .filter(Boolean);

  const transcript =
    typeof payload?.text === "string" && payload.text.trim()
      ? payload.text.trim()
      : segments.map((segment) => segment.text).join("\n").trim();

  if (!transcript) {
    throw new Error("WhisperX returned an empty transcript");
  }

  return {
    transcript,
    segments,
    speakers: Array.from(
      new Set(segments.map((segment) => segment.speaker).filter((speaker) => Boolean(speaker))),
    ),
    language: typeof payload?.language === "string" ? payload.language : null,
    metadata: {
      model: typeof payload?.metadata?.model === "string" ? payload.metadata.model : null,
      device: typeof payload?.metadata?.device === "string" ? payload.metadata.device : null,
      aligned:
        typeof payload?.metadata?.aligned === "boolean" ? payload.metadata.aligned : null,
      diarized:
        typeof payload?.metadata?.diarized === "boolean" ? payload.metadata.diarized : null,
    },
  };
}

function normalizeTimestamp(primary, secondary, assumeSeconds) {
  if (Number.isFinite(primary)) return Math.round(primary);
  if (Number.isFinite(secondary)) {
    return Math.round(assumeSeconds ? secondary * 1000 : secondary);
  }
  return null;
}

function normalizeSpeaker(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized ? normalized : null;
}
