import { cleanText } from "./utils.js";

const SPEAKER_PATTERN =
  /^[-*•]?\s*([\p{L}\p{N}\p{Script=Han}][\p{L}\p{N}\p{Script=Han}\s._-]{0,24})[：:]\s*(.+)$/u;
const MAX_SPEAKER_WORDS = 4;
const REJECTED_PREFIXES = new Set(["http", "https", "www"]);

export function applySpeakerHeuristics(segments, { mode = "auto" } = {}) {
  if (mode === "none") {
    return {
      segments: segments.map((segment) => ({ ...segment, speaker: null })),
      speakers: [],
    };
  }

  const speakers = new Set();
  const nextSegments = segments.map((segment) => {
    const text = cleanText(segment.text);
    const match = text.match(SPEAKER_PATTERN);
    if (!match) {
      return { ...segment, text, speaker: null };
    }

    const speaker = normalizeSpeakerName(match[1] ?? "");
    const remainder = cleanText(match[2] ?? "");
    if (!speaker || !remainder) {
      return { ...segment, text, speaker: null };
    }

    speakers.add(speaker);
    return { ...segment, text: remainder, speaker };
  });

  return {
    segments: nextSegments,
    speakers: Array.from(speakers),
  };
}

function normalizeSpeakerName(value) {
  const normalized = cleanText(value)
    .replace(/\s+/g, " ")
    .replace(/[.]+$/, "")
    .trim();
  if (!normalized) return null;
  const lower = normalized.toLowerCase();
  if (REJECTED_PREFIXES.has(lower)) return null;
  if (normalized.split(/\s+/).length > MAX_SPEAKER_WORDS) return null;
  if (/^\d+$/.test(normalized)) return null;
  if (normalized.includes("://")) return null;
  if (/^[a-z]/.test(normalized)) return null;
  return normalized;
}
