import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "./process.js";

function resolveYtDlpPath() {
  return process.env.DIALOG_YT_DLP_PATH?.trim() || "yt-dlp";
}

function buildCookiesArgs() {
  const value = process.env.DIALOG_YTDLP_COOKIES_FROM_BROWSER?.trim() || "chrome";
  return ["--cookies-from-browser", value];
}

function buildExtractorArgs(url) {
  const override = process.env.DIALOG_YTDLP_EXTRACTOR_ARGS?.trim();
  if (override) {
    return ["--extractor-args", override];
  }

  if (isYouTubeUrl(url)) {
    return ["--extractor-args", "youtube:player_client=tv"];
  }

  return [];
}

function buildFormatArgs(url) {
  const override = process.env.DIALOG_YTDLP_FORMAT?.trim();
  if (override) {
    return ["-f", override];
  }

  if (isYouTubeUrl(url)) {
    return ["-f", "bestaudio/best"];
  }

  return [];
}

function buildYtDlpEnv(url) {
  const env = { ...process.env };
  if (isLocalUrl(url)) {
    const noProxy = mergeNoProxy(env.NO_PROXY, ["127.0.0.1", "localhost", "::1"]);
    env.NO_PROXY = noProxy;
    env.no_proxy = noProxy;
  }
  return env;
}

export async function downloadAudioForTranscription(
  url,
  { logger = null, ytDlpPath = resolveYtDlpPath() } = {},
) {
  const tempDir = await mkdtemp(path.join(tmpdir(), "unseal-audio-"));
  const outputTemplate = path.join(tempDir, "audio.%(ext)s");
  const metadata = await resolveMediaMetadata(url, { ytDlpPath }).catch(() => null);

  await runCommand(
    ytDlpPath,
    [
      "--ignore-config",
      "--extract-audio",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "0",
      "--no-playlist",
      "--no-progress",
      "--newline",
      ...buildFormatArgs(url),
      ...buildExtractorArgs(url),
      ...buildCookiesArgs(),
      "--remote-components", "ejs:github",
      "-o",
      outputTemplate,
      url,
    ],
    {
      env: buildYtDlpEnv(url),
      onStderrLine: logger ? (line) => logger(`yt-dlp: ${line}`) : null,
    },
  );

  const entries = await readdir(tempDir);
  const audioFile = entries.find((entry) => !entry.endsWith(".part"));
  if (!audioFile) {
    throw new Error("yt-dlp finished without producing an audio file");
  }

  const filePath = path.join(tempDir, audioFile);
  return {
    filePath,
    metadata,
    cleanup: async () => {
      await rm(tempDir, { recursive: true, force: true });
    },
  };
}

export async function resolveMediaMetadata(url, { ytDlpPath = resolveYtDlpPath() } = {}) {
  const { stdout } = await runCommand(
    ytDlpPath,
    [
      "--ignore-config",
      "--skip-download",
      "--dump-single-json",
      "--no-warnings",
      ...buildFormatArgs(url),
      ...buildExtractorArgs(url),
      ...buildCookiesArgs(),
      "--remote-components", "ejs:github",
      url,
    ],
    {
      env: buildYtDlpEnv(url),
    },
  );

  const parsed = JSON.parse(stdout);
  return {
    title: typeof parsed?.title === "string" ? parsed.title.trim() : null,
    durationSeconds:
      typeof parsed?.duration === "number" && Number.isFinite(parsed.duration)
        ? parsed.duration
        : null,
    webpageUrl:
      typeof parsed?.webpage_url === "string" && parsed.webpage_url.trim()
        ? parsed.webpage_url.trim()
        : null,
  };
}

function isYouTubeUrl(url) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    return hostname === "youtu.be" || hostname.endsWith("youtube.com");
  } catch {
    return false;
  }
}

function isLocalUrl(url) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

function mergeNoProxy(existing, additions) {
  const current = String(existing ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const value of additions) {
    if (!current.includes(value)) {
      current.push(value);
    }
  }
  return current.join(",");
}
