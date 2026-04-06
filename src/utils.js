const HTML_ENTITY_MAP = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeHtmlEntities(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (_match, entity) => {
    const normalized = String(entity);
    if (normalized.startsWith("#x") || normalized.startsWith("#X")) {
      const codePoint = Number.parseInt(normalized.slice(2), 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : _match;
    }
    if (normalized.startsWith("#")) {
      const codePoint = Number.parseInt(normalized.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : _match;
    }
    return HTML_ENTITY_MAP[normalized] ?? _match;
  });
}

export function cleanText(value) {
  return decodeHtmlEntities(String(value)).replace(/\s+/g, " ").trim();
}

export function cleanLineBreakText(value) {
  return decodeHtmlEntities(String(value))
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseJson(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function extractMetaContent(html, name, attribute = "name") {
  const escapedName = escapeForRegExp(name);
  const escapedAttribute = escapeForRegExp(attribute);
  const pattern = new RegExp(
    `<meta[^>]+${escapedAttribute}=["']${escapedName}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    "i",
  );
  const match = html.match(pattern);
  return match ? decodeHtmlEntities(match[1] ?? "").trim() : null;
}

export function extractTitleTag(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeHtmlEntities(match[1] ?? "").trim() : null;
}

export function stripTitleSuffix(title, suffixes) {
  let value = title?.trim() ?? "";
  if (!value) return null;
  for (const suffix of suffixes) {
    if (value.endsWith(suffix)) {
      value = value.slice(0, -suffix.length).trim();
    }
  }
  return value || null;
}

export function resolveAbsoluteUrl(candidate, baseUrl) {
  try {
    return new URL(candidate, baseUrl).toString();
  } catch {
    return null;
  }
}

export function extractBalancedObject(source, markers) {
  for (const marker of markers) {
    let fromIndex = 0;
    while (fromIndex < source.length) {
      const markerIndex = source.indexOf(marker, fromIndex);
      if (markerIndex === -1) break;
      const objectStart = source.indexOf("{", markerIndex + marker.length);
      if (objectStart === -1) break;
      const slice = sliceBalanced(source, objectStart, "{", "}");
      if (slice) {
        const parsed = parseJson(slice, null);
        if (parsed) return parsed;
      }
      fromIndex = markerIndex + marker.length;
    }
  }
  return null;
}

export function sliceBalanced(source, startIndex, openChar, closeChar) {
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let index = startIndex; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === openChar) {
      depth += 1;
      continue;
    }
    if (char === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

export function buildTranscriptText(segments) {
  return segments
    .map((segment) => cleanLineBreakText(segment.text))
    .filter(Boolean)
    .join("\n");
}

export function formatTimestampMs(ms) {
  const safe = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function parseTimestampToMs(value, assumeSeconds = false) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(assumeSeconds ? value * 1000 : value);
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? Math.round((assumeSeconds ? numeric * 1000 : numeric)) : null;
  }
  const parts = trimmed.split(":").map((part) => part.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  const seconds = Number(parts.pop());
  const minutes = Number(parts.pop());
  const hours = parts.length > 0 ? Number(parts.pop()) : 0;
  if (![seconds, minutes, hours].every((item) => Number.isFinite(item) && item >= 0)) {
    return null;
  }
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
}

export function escapeForRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function pickPreferredLanguage(candidates, preferredLanguage) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const preferred = preferredLanguage?.trim().toLowerCase() ?? "";
  let bestCandidate = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    const language =
      String(candidate?.languageCode ?? candidate?.language ?? candidate?.lan ?? "")
        .trim()
        .toLowerCase();
    let score = 0;
    if (preferred) {
      if (language === preferred) score += 200;
      if (language.startsWith(`${preferred}-`) || preferred.startsWith(`${language}-`)) score += 160;
    }
    if (language.startsWith("en")) score += 80;
    if (language.startsWith("zh")) score += 60;
    if (candidate?.isManual) score += 100;
    if (candidate?.isAuto) score -= 40;
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  return bestCandidate ?? candidates[0] ?? null;
}

export function removeNullish(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value != null));
}
