import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fetchJson, fetchText } from "./fetch.js";
import { runCommand } from "./process.js";
import {
  buildTranscriptText,
  cleanText,
  extractBalancedObject,
  extractMetaContent,
  extractTitleTag,
  parseTimestampToMs,
  pickPreferredLanguage,
  removeNullish,
  resolveAbsoluteUrl,
  stripTitleSuffix,
} from "./utils.js";

const WATCH_URL = "https://www.youtube.com/watch?v=";

export async function fetchYouTubeTranscript(url, { fetchImpl = fetch, language } = {}) {
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) {
    throw new Error("Invalid YouTube URL");
  }

  const watchUrl = `${WATCH_URL}${videoId}`;
  const fetchNotes = [];

  // Try fetch-based subtitle extraction first
  const fetchResult = await tryFetchBasedExtraction(watchUrl, videoId, { fetchImpl, language }).catch((error) => {
    fetchNotes.push(`Fetch-based extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });
  if (fetchResult) return fetchResult;

  // Fallback: use yt-dlp with browser cookies to download subtitles directly
  fetchNotes.push("Trying yt-dlp subtitle download");
  const ytdlpResult = await tryYtDlpSubtitles(videoId, language).catch(() => null);
  if (ytdlpResult && ytdlpResult.segments.length > 0) {
    return buildResult({
      url: watchUrl,
      title: ytdlpResult.title ?? videoId,
      description: null,
      language: ytdlpResult.language ?? language ?? null,
      segments: ytdlpResult.segments,
      diagnostics: {
        strategy: "ytdlp-subtitles",
        notes: [...fetchNotes, ...(ytdlpResult.isAuto ? ["Used automatic captions"] : [])],
      },
      metadata: removeNullish({ videoId, isAuto: ytdlpResult.isAuto || null }),
    });
  }

  throw new Error("No YouTube transcript or usable caption track found");
}

async function tryFetchBasedExtraction(watchUrl, videoId, { fetchImpl, language }) {
  const html = await fetchText(watchUrl, {
    fetchImpl,
    headers: {
      accept: "text/html,application/xhtml+xml",
    },
  });

  const ytcfg = extractBalancedObject(html, ["ytcfg.set(", "ytcfg.data_ = "]);
  const playerResponse = extractBalancedObject(html, [
    "var ytInitialPlayerResponse = ",
    "ytInitialPlayerResponse = ",
    'window["ytInitialPlayerResponse"] = ',
    "window.ytInitialPlayerResponse = ",
  ]);

  const title =
    stripTitleSuffix(extractMetaContent(html, "og:title", "property"), [" - YouTube"]) ??
    stripTitleSuffix(extractTitleTag(html), [" - YouTube"]) ??
    videoId;
  const description = extractMetaContent(html, "description");

  const youtubeiNotes = [];
  let youtubeiSegments = [];
  try {
    youtubeiSegments = await tryYoutubeiTranscript({
      fetchImpl,
      ytcfg,
      transcriptParams: resolveTranscriptParams(html, playerResponse),
      watchUrl,
    });
  } catch (error) {
    youtubeiNotes.push(
      `youtubei failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (youtubeiSegments.length > 0) {
    return buildResult({
      url: watchUrl,
      title,
      description,
      language,
      segments: youtubeiSegments,
      diagnostics: {
        strategy: "youtubei",
        notes: [],
      },
      metadata: {
        videoId,
      },
    });
  }

  const captionTrack = selectCaptionTrack(playerResponse, language);
  const notes = [...youtubeiNotes];
  if (captionTrack) {
    try {
      const captionSegments = await fetchCaptionTrackSegments(captionTrack, watchUrl, { fetchImpl });
      if (captionSegments.length > 0) {
        return buildResult({
          url: watchUrl,
          title,
          description,
          language: captionTrack.languageCode ?? language ?? null,
          segments: captionSegments,
          diagnostics: {
            strategy: "captionTracks",
            notes: [
              ...notes,
              ...(captionTrack.isAuto ? ["Used automatic captions"] : []),
            ],
          },
          metadata: removeNullish({
            videoId,
            trackLanguage: captionTrack.languageCode ?? null,
            trackName: captionTrack.name ?? null,
            isAuto: captionTrack.isAuto || null,
          }),
        });
      }
      notes.push("HTML caption track returned no transcript; trying Android player fallback");
    } catch (error) {
      notes.push(
        `HTML caption track failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const androidTrack = await fetchAndroidCaptionTrack({
    fetchImpl,
    apiKey: resolveInnertubeApiKey(html, ytcfg),
    videoId,
    language,
  });
  if (androidTrack) {
    const androidSegments = await fetchCaptionTrackSegments(androidTrack, watchUrl, { fetchImpl });
    if (androidSegments.length > 0) {
      return buildResult({
        url: watchUrl,
        title,
        description,
        language: androidTrack.languageCode ?? language ?? null,
        segments: androidSegments,
        diagnostics: {
          strategy: "androidPlayerCaptions",
          notes: [
            ...notes,
            ...(androidTrack.isAuto ? ["Used automatic captions"] : []),
          ],
        },
        metadata: removeNullish({
          videoId,
          trackLanguage: androidTrack.languageCode ?? null,
          trackName: androidTrack.name ?? null,
          isAuto: androidTrack.isAuto || null,
        }),
      });
    }
  }

  return null;
}

function buildResult({ url, title, description, language, segments, diagnostics, metadata }) {
  return {
    platform: "youtube",
    url,
    title,
    description,
    language: language ?? null,
    transcript: buildTranscriptText(segments),
    segments,
    diagnostics,
    metadata,
  };
}

export function extractYouTubeVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") {
      const id = parsed.pathname.replace(/^\/+/, "").split("/")[0];
      return id && id.length === 11 ? id : null;
    }
    if (parsed.hostname.includes("youtube.com")) {
      const id = parsed.searchParams.get("v");
      if (id && id.length === 11) return id;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts[0] === "shorts" && parts[1] && parts[1].length === 11) {
        return parts[1];
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function tryYoutubeiTranscript({ fetchImpl, ytcfg, transcriptParams, watchUrl }) {
  const apiKey = ytcfg?.INNERTUBE_API_KEY ?? null;
  const context = ytcfg?.INNERTUBE_CONTEXT ?? null;
  const params = transcriptParams ?? null;
  if (!apiKey || !context || !params) {
    return [];
  }

  const payload = await fetchJson(`https://www.youtube.com/youtubei/v1/get_transcript?key=${apiKey}`, {
    fetchImpl,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      referer: watchUrl,
      origin: "https://www.youtube.com",
      "x-goog-authuser": "0",
      "x-youtube-bootstrap-logged-in": "false",
      ...(ytcfg?.INNERTUBE_CONTEXT_CLIENT_NAME != null
        ? { "x-youtube-client-name": String(ytcfg.INNERTUBE_CONTEXT_CLIENT_NAME) }
        : {}),
      ...(ytcfg?.INNERTUBE_CONTEXT_CLIENT_VERSION
        ? { "x-youtube-client-version": String(ytcfg.INNERTUBE_CONTEXT_CLIENT_VERSION) }
        : {}),
      ...(ytcfg?.VISITOR_DATA ? { "x-goog-visitor-id": String(ytcfg.VISITOR_DATA) } : {}),
      ...(ytcfg?.PAGE_CL != null ? { "x-youtube-page-cl": String(ytcfg.PAGE_CL) } : {}),
      ...(ytcfg?.PAGE_BUILD_LABEL
        ? { "x-youtube-page-label": String(ytcfg.PAGE_BUILD_LABEL) }
        : {}),
    },
    body: JSON.stringify({
      context: {
        ...context,
        client: {
          ...(context.client ?? {}),
          originalUrl: watchUrl,
        },
      },
      params,
    }),
  });

  return parseYoutubeiTranscript(payload);
}

function resolveTranscriptParams(html, playerResponse) {
  const direct = playerResponse?.getTranscriptEndpoint?.params ?? null;
  if (direct) return direct;
  const htmlMatch = html.match(/"getTranscriptEndpoint":\{"params":"([^"]+)"/);
  return htmlMatch?.[1] ?? null;
}

function parseYoutubeiTranscript(payload) {
  const segments = [];
  const actions = payload?.actions ?? [];

  for (const action of actions) {
    const initialSegments =
      action?.updateEngagementPanelAction?.content?.transcriptRenderer?.content
        ?.transcriptSearchPanelRenderer?.body?.transcriptSegmentListRenderer?.initialSegments ?? [];

    for (const item of initialSegments) {
      const renderer = item?.transcriptSegmentRenderer;
      if (!renderer) continue;
      const text = cleanText((renderer.snippet?.runs ?? []).map((run) => run?.text ?? "").join(""));
      if (!text) continue;
      const startMs =
        parseTimestampToMs(renderer.startMs, false) ??
        parseTimestampToMs(renderer.startTimeText?.simpleText ?? "", false) ??
        0;
      const durationMs = parseTimestampToMs(renderer.durationMs, false);
      segments.push({
        startMs,
        endMs: durationMs != null ? startMs + durationMs : null,
        text,
      });
    }
  }

  return segments;
}

function selectCaptionTrack(playerResponse, language) {
  const trackList =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const automaticTrackList =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.automaticCaptions ?? [];
  if (!Array.isArray(trackList) && !Array.isArray(automaticTrackList)) return null;

  const normalizedTracks = [...(Array.isArray(trackList) ? trackList : []), ...(Array.isArray(automaticTrackList) ? automaticTrackList : [])].map((track) => ({
    baseUrl: track.baseUrl,
    languageCode: track.languageCode ?? null,
    name:
      track.name?.simpleText ??
      (track.name?.runs ?? []).map((run) => run?.text ?? "").join("") ??
      null,
    isAuto:
      track.kind === "asr" ||
      String(track.vssId ?? "").toLowerCase().includes(".asr") ||
      false,
    isManual:
      !(track.kind === "asr" || String(track.vssId ?? "").toLowerCase().includes(".asr")),
  }));

  return pickPreferredLanguage(normalizedTracks, language);
}

async function fetchCaptionTrackSegments(track, baseUrl, { fetchImpl }) {
  const jsonUrl = withCaptionFormat(track.baseUrl, "json3");
  const jsonPayload = await tryFetchJson(jsonUrl, fetchImpl);
  if (jsonPayload) {
    const parsed = parseYoutubeJson3(jsonPayload);
    if (parsed.length > 0) return parsed;
  }

  const rawXml = await fetchText(resolveAbsoluteUrl(track.baseUrl, baseUrl) ?? track.baseUrl, {
    fetchImpl,
    headers: {
      accept: "application/json,text/xml,text/plain,*/*",
      referer: baseUrl,
    },
  });
  return parseYoutubeXml(rawXml);
}

async function tryFetchJson(url, fetchImpl) {
  try {
    return await fetchJson(url, {
      fetchImpl,
      headers: {
        accept: "application/json,text/plain,*/*",
      },
    });
  } catch {
    return null;
  }
}

function withCaptionFormat(baseUrl, format) {
  try {
    const parsed = new URL(baseUrl);
    parsed.searchParams.set("fmt", format);
    return parsed.toString();
  } catch {
    return baseUrl;
  }
}

function parseYoutubeJson3(payload) {
  const events = Array.isArray(payload?.events) ? payload.events : [];
  const segments = [];
  for (const event of events) {
    const text = cleanText((event?.segs ?? []).map((segment) => segment?.utf8 ?? "").join(""));
    if (!text) continue;
    const startMs = Number(event?.tStartMs ?? 0);
    const durationMs = Number(event?.dDurationMs ?? 0);
    segments.push({
      startMs: Number.isFinite(startMs) ? startMs : 0,
      endMs: Number.isFinite(durationMs) && durationMs > 0 ? startMs + durationMs : null,
      text,
    });
  }
  return segments;
}

function parseYoutubeXml(xml) {
  const segments = [];
  const pattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;

  for (const match of xml.matchAll(pattern)) {
    const attrs = match[1] ?? "";
    const text = cleanText(match[2] ?? "");
    if (!text) continue;
    const startMatch = attrs.match(/\bstart="([^"]+)"/);
    const durationMatch = attrs.match(/\bdur="([^"]+)"/);
    const startSeconds = Number(startMatch?.[1] ?? "0");
    const durationSeconds = Number(durationMatch?.[1] ?? "0");
    const startMs = Number.isFinite(startSeconds) ? Math.round(startSeconds * 1000) : 0;
    const endMs =
      Number.isFinite(durationSeconds) && durationSeconds > 0
        ? startMs + Math.round(durationSeconds * 1000)
        : null;
    segments.push({ startMs, endMs, text });
  }

  return segments;
}

function resolveInnertubeApiKey(html, ytcfg) {
  if (ytcfg?.INNERTUBE_API_KEY) return String(ytcfg.INNERTUBE_API_KEY);
  const match =
    html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) ??
    html.match(/INNERTUBE_API_KEY\\":\\"([^\\"]+)\\"/);
  return match?.[1] ?? null;
}

async function fetchAndroidCaptionTrack({ fetchImpl, apiKey, videoId, language }) {
  if (!apiKey) return null;
  const payload = await fetchJson(`https://www.youtube.com/youtubei/v1/player?key=${apiKey}`, {
    fetchImpl,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "accept-language": "en-US,en;q=0.9",
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: "ANDROID",
          clientVersion: "20.10.38",
        },
      },
      videoId,
    }),
  });

  return selectCaptionTrack(payload, language);
}

async function tryYtDlpSubtitles(videoId, language) {
  const ytDlpPath = process.env.DIALOG_YT_DLP_PATH?.trim() || "yt-dlp";
  const cookiesBrowser = process.env.DIALOG_YTDLP_COOKIES_FROM_BROWSER?.trim() || "chrome";
  const tempDir = await mkdtemp(path.join(tmpdir(), "unseal-subs-"));

  try {
    const subLang = language ?? "en";
    await runCommand(ytDlpPath, [
      "--ignore-config",
      "--skip-download",
      "--write-sub",
      "--write-auto-sub",
      "--sub-lang", subLang,
      "--sub-format", "json3",
      "--no-playlist",
      "--no-progress",
      "--cookies-from-browser", cookiesBrowser,
      "--remote-components", "ejs:github",
      "--extractor-args", "youtube:player_client=tv",
      "-o", path.join(tempDir, "%(id)s"),
      `https://www.youtube.com/watch?v=${videoId}`,
    ]);

    const entries = await readdir(tempDir);
    const subFile = entries.find((f) => f.endsWith(".json3"));
    if (!subFile) return null;

    const isAuto = subFile.includes(".auto.");
    const raw = await readFile(path.join(tempDir, subFile), "utf8");
    const payload = JSON.parse(raw);
    const segments = parseYoutubeJson3(payload);

    // Also try to get title from yt-dlp metadata
    let title = null;
    try {
      const { stdout } = await runCommand(ytDlpPath, [
        "--ignore-config",
        "--skip-download",
        "--print", "title",
        "--no-warnings",
        "--cookies-from-browser", cookiesBrowser,
        "--remote-components", "ejs:github",
        "--extractor-args", "youtube:player_client=tv",
        `https://www.youtube.com/watch?v=${videoId}`,
      ]);
      title = stdout.trim() || null;
    } catch {
      // title is optional
    }

    return { segments, isAuto, title, language: subLang };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
