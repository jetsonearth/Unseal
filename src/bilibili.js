import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fetchJson, fetchText } from "./fetch.js";
import {
  buildTranscriptText,
  cleanLineBreakText,
  cleanText,
  extractBalancedObject,
  extractMetaContent,
  extractTitleTag,
  pickPreferredLanguage,
  removeNullish,
  resolveAbsoluteUrl,
  stripTitleSuffix,
} from "./utils.js";

const VIDEO_HOST_PATTERN = /(^|\.)bilibili\.com$/i;

export async function fetchBilibiliTranscript(url, { fetchImpl = fetch, language } = {}) {
  const parsedUrl = new URL(url);
  if (!VIDEO_HOST_PATTERN.test(parsedUrl.hostname)) {
    throw new Error("Invalid Bilibili URL");
  }

  const html = await fetchText(parsedUrl.toString(), {
    fetchImpl,
    headers: {
      accept: "text/html,application/xhtml+xml",
      referer: "https://www.bilibili.com",
    },
  });

  const initialState = extractBalancedObject(html, [
    "window.__INITIAL_STATE__=",
    "window.__INITIAL_STATE__ = ",
  ]);
  const playinfo = extractBalancedObject(html, [
    "window.__playinfo__=",
    "window.__playinfo__ = ",
  ]);
  const videoData = initialState?.videoData ?? null;
  const pageIndex = resolvePageIndex(parsedUrl);
  const currentPage = videoData?.pages?.[pageIndex - 1] ?? videoData?.pages?.[0] ?? null;
  const bvid = videoData?.bvid ?? currentPage?.bvid ?? null;
  const cid =
    currentPage?.cid ??
    videoData?.cid ??
    videoData?.embedPlayer?.cid ??
    playinfo?.data?.cid ??
    null;

  if (!bvid || !cid) {
    throw new Error("Could not resolve Bilibili bvid/cid");
  }

  const subtitleTracks = await resolveSubtitleTracks({
    url: parsedUrl.toString(),
    fetchImpl,
    initialState,
    playinfo,
    bvid,
    cid,
  });

  if (subtitleTracks.length === 0) {
    throw new Error("No Bilibili subtitles found");
  }

  const chosenTrack = pickPreferredLanguage(
    subtitleTracks.map((track) => ({
      ...track,
      languageCode: track.languageCode,
      language: track.languageCode,
      isManual: true,
      isAuto: false,
    })),
    language,
  );
  if (!chosenTrack?.url) {
    throw new Error("Failed to select a Bilibili subtitle track");
  }

  const subtitlePayload = await fetchJson(chosenTrack.url, {
    fetchImpl,
    headers: {
      referer: parsedUrl.toString(),
      accept: "application/json,text/plain,*/*",
    },
  });
  const segments = parseBilibiliSubtitleJson(subtitlePayload);
  if (segments.length === 0) {
    throw new Error("Bilibili subtitle payload was empty");
  }

  const title =
    stripTitleSuffix(extractMetaContent(html, "og:title", "property"), ["_哔哩哔哩_bilibili"]) ??
    stripTitleSuffix(extractTitleTag(html), ["_哔哩哔哩_bilibili"]) ??
    videoData?.title ??
    bvid;

  return {
    platform: "bilibili",
    url: parsedUrl.toString(),
    title,
    description: extractMetaContent(html, "description"),
    language: chosenTrack.languageCode ?? language ?? null,
    transcript: buildTranscriptText(segments),
    segments,
    diagnostics: {
      strategy: "bilibili-player-v2",
      notes: [],
    },
    metadata: removeNullish({
      bvid,
      cid,
      page: pageIndex,
      trackLanguage: chosenTrack.languageCode ?? null,
      trackName: chosenTrack.name ?? null,
    }),
  };
}

function resolvePageIndex(url) {
  const raw = url.searchParams.get("p") ?? url.searchParams.get("page") ?? "1";
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

async function resolveSubtitleTracks({ url, fetchImpl, initialState, playinfo, bvid, cid }) {
  const tracks = [
    ...normalizeTracks(initialState?.videoData?.subtitle?.list ?? [], url),
    ...normalizeTracks(playinfo?.data?.subtitle?.subtitles ?? [], url),
  ];
  if (tracks.length > 0) {
    return dedupeTracks(tracks);
  }

  const payload = await fetchJson(`https://api.bilibili.com/x/player/v2?cid=${cid}&bvid=${bvid}`, {
    fetchImpl,
    headers: {
      referer: url,
      accept: "application/json,text/plain,*/*",
    },
  });

  return dedupeTracks(normalizeTracks(payload?.data?.subtitle?.subtitles ?? [], url));
}

function normalizeTracks(rawTracks, baseUrl) {
  if (!Array.isArray(rawTracks)) return [];
  return rawTracks
    .map((track) => {
      const subtitleUrlCandidate = String(
        track?.subtitle_url ?? track?.url ?? track?.sub_url ?? "",
      ).trim();
      if (!subtitleUrlCandidate) return null;
      const resolvedUrl = resolveAbsoluteUrl(
        subtitleUrlCandidate,
        baseUrl,
      );
      if (!resolvedUrl) return null;
      return {
        url: resolvedUrl,
        languageCode: String(track?.lan ?? track?.language ?? "").trim() || null,
        name: cleanText(track?.lan_doc ?? track?.name ?? track?.id_str ?? "") || null,
      };
    })
    .filter(Boolean);
}

function dedupeTracks(tracks) {
  const seen = new Set();
  const result = [];
  for (const track of tracks) {
    if (!track?.url || seen.has(track.url)) continue;
    seen.add(track.url);
    result.push(track);
  }
  return result;
}

function parseBilibiliSubtitleJson(payload) {
  const rows = Array.isArray(payload?.body) ? payload.body : [];
  return rows
    .map((row) => {
      const text = cleanLineBreakText(row?.content ?? row?.text ?? "");
      if (!text) return null;
      const fromSeconds = Number(row?.from ?? row?.start ?? 0);
      const toSeconds = Number(row?.to ?? row?.end ?? 0);
      const startMs = Number.isFinite(fromSeconds) ? Math.round(fromSeconds * 1000) : 0;
      const endMs =
        Number.isFinite(toSeconds) && toSeconds > 0 ? Math.round(toSeconds * 1000) : null;
      return {
        startMs,
        endMs,
        text,
      };
    })
    .filter(Boolean);
}

export function isBilibiliUrl(url) {
  try {
    return VIDEO_HOST_PATTERN.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export async function downloadBilibiliAudio(url, { fetchImpl = fetch, logger = null } = {}) {
  const parsedUrl = new URL(url);
  if (!VIDEO_HOST_PATTERN.test(parsedUrl.hostname)) {
    throw new Error("Invalid Bilibili URL");
  }

  logger?.("Bilibili: fetching page for audio stream");
  const html = await fetchText(parsedUrl.toString(), {
    fetchImpl,
    headers: {
      accept: "text/html,application/xhtml+xml",
      referer: "https://www.bilibili.com",
    },
  });

  const playinfo = extractBalancedObject(html, [
    "window.__playinfo__=",
    "window.__playinfo__ = ",
  ]);
  const initialState = extractBalancedObject(html, [
    "window.__INITIAL_STATE__=",
    "window.__INITIAL_STATE__ = ",
  ]);

  const audioStreams = playinfo?.data?.dash?.audio;
  if (!Array.isArray(audioStreams) || audioStreams.length === 0) {
    throw new Error("No audio streams found in Bilibili playinfo");
  }

  // Pick highest bandwidth audio stream
  const sorted = [...audioStreams].sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
  const stream = sorted[0];
  const audioUrl = stream.baseUrl ?? stream.base_url ?? stream.backupUrl?.[0] ?? null;
  if (!audioUrl) {
    throw new Error("No audio URL found in Bilibili stream data");
  }

  logger?.("Bilibili: downloading audio stream");
  const response = await fetchImpl(audioUrl, {
    headers: {
      referer: "https://www.bilibili.com",
      origin: "https://www.bilibili.com",
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
    },
  });

  if (!response.ok) {
    throw new Error(`Bilibili audio download failed (${response.status})`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const tempDir = await mkdtemp(path.join(tmpdir(), "unseal-bili-audio-"));
  const ext = stream.mimeType?.includes("mp4") || stream.codecs?.startsWith("mp4a") ? "m4a" : "webm";
  const filePath = path.join(tempDir, `audio.${ext}`);
  await writeFile(filePath, buffer);

  const videoData = initialState?.videoData ?? null;
  const title =
    stripTitleSuffix(extractMetaContent(html, "og:title", "property"), ["_哔哩哔哩_bilibili"]) ??
    stripTitleSuffix(extractTitleTag(html), ["_哔哩哔哩_bilibili"]) ??
    videoData?.title ??
    null;

  const durationSeconds =
    typeof videoData?.duration === "number" && Number.isFinite(videoData.duration)
      ? videoData.duration
      : null;

  logger?.("Bilibili: audio ready");
  return {
    filePath,
    metadata: { title, durationSeconds, webpageUrl: parsedUrl.toString() },
    cleanup: async () => {
      await rm(tempDir, { recursive: true, force: true });
    },
  };
}
