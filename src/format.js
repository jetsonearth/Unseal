import { formatTimestampMs } from "./utils.js";

export function formatReadableTranscript(result, { timestamps = true } = {}) {
  const lines = [];
  lines.push(`# ${result.title ?? "Untitled"}`);
  lines.push("");
  lines.push(`Source: ${result.platform} (${result.diagnostics.strategy})`);
  lines.push(`URL: ${result.url}`);
  if (result.language) {
    lines.push(`Language: ${result.language}`);
  }
  if (result.speakers.length > 0) {
    lines.push(`Speakers: ${result.speakers.join(", ")}`);
  }
  lines.push("");

  const blocks = groupSegments(result.segments);
  for (const block of blocks) {
    const prefix = timestamps ? `[${formatTimestampMs(block.startMs)}]` : null;
    if (prefix && block.speaker) {
      lines.push(`${prefix} ${block.speaker}`);
    } else if (prefix) {
      lines.push(prefix);
    } else if (block.speaker) {
      lines.push(block.speaker);
    }
    lines.push(block.text);
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

function groupSegments(segments) {
  const blocks = [];

  for (const segment of segments) {
    const text = String(segment.text ?? "").trim();
    if (!text) continue;

    const current = blocks[blocks.length - 1];
    const gapMs = current && segment.startMs != null ? segment.startMs - current.endMs : Number.POSITIVE_INFINITY;
    const canMerge =
      current &&
      current.speaker === (segment.speaker ?? null) &&
      gapMs <= 12_000 &&
      current.text.length <= 320;

    if (canMerge) {
      current.text = `${current.text} ${text}`.trim();
      current.endMs = segment.endMs ?? segment.startMs ?? current.endMs;
      continue;
    }

    blocks.push({
      startMs: segment.startMs ?? 0,
      endMs: segment.endMs ?? segment.startMs ?? 0,
      speaker: segment.speaker ?? null,
      text,
    });
  }

  return blocks;
}
