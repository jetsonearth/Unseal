import { downloadAudioForTranscription } from "./audio.js";
import { transcribeWithAssemblyAi } from "./assemblyai.js";
import { downloadBilibiliAudio, isBilibiliUrl } from "./bilibili.js";
import { transcribeWithSoniox } from "./soniox.js";
import { detectWhisperxSupport, transcribeWithWhisperx } from "./whisperx.js";

export class NoAsrProviderError extends Error {
  constructor(message = "No ASR provider available") {
    super(message);
    this.name = "NoAsrProviderError";
  }
}

export async function transcribeUrlWithAsr(
  url,
  {
    fetchImpl = fetch,
    logger = null,
    language = null,
    keepAudio = false,
    asrProvider = "auto",
    diarization = "on",
    minSpeakers = null,
    maxSpeakers = null,
    env = process.env,
    downloadAudioImpl = downloadAudioForTranscription,
    probeWhisperxImpl = detectWhisperxSupport,
  } = {},
) {
  const providers = await resolveAsrProviderCandidates({
    asrProvider,
    diarization,
    env,
    probeWhisperxImpl,
  });

  if (providers.length === 0) {
    throw new NoAsrProviderError(
      "No ASR provider available. Install WhisperX or set ASSEMBLYAI_API_KEY.",
    );
  }

  const downloaded = isBilibiliUrl(url)
    ? await downloadBilibiliAudio(url, { fetchImpl, logger })
    : await downloadAudioImpl(url, { logger });
  const providerErrors = [];

  try {
    for (const provider of providers) {
      logger?.(`ASR: trying ${provider.name}`);
      try {
        const transcript =
          provider.name === "whisperx"
            ? await transcribeWithWhisperx(downloaded.filePath, {
                env,
                logger,
                language,
                diarization,
                minSpeakers,
                maxSpeakers,
              })
            : provider.name === "soniox"
              ? await transcribeWithSoniox(downloaded.filePath, {
                  apiKey: env.SONIOX_API_KEY ?? "",
                  fetchImpl,
                  logger,
                  language,
                })
              : await transcribeWithAssemblyAi(downloaded.filePath, {
                  apiKey: env.ASSEMBLYAI_API_KEY ?? "",
                  fetchImpl,
                  logger,
                  language,
                });

        return {
          platform: inferPlatform(url),
          url,
          title: downloaded.metadata?.title ?? null,
          description: null,
          language: transcript.language ?? language ?? null,
          transcript: transcript.transcript,
          segments: transcript.segments,
          speakers: transcript.speakers,
          diagnostics: {
            strategy: provider.strategy,
            notes: [
              ...providerErrors,
              ...(keepAudio ? [`Kept audio at ${downloaded.filePath}`] : []),
            ],
          },
          metadata: {
            ...transcript.metadata,
            asrProvider: provider.name,
            audioPath: keepAudio ? downloaded.filePath : null,
            durationSeconds: downloaded.metadata?.durationSeconds ?? null,
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        providerErrors.push(`${provider.name} failed: ${message}`);
        logger?.(`ASR: ${provider.name} failed: ${message}`);
      }
    }
  } finally {
    if (!keepAudio) {
      await downloaded.cleanup();
    }
  }

  throw new Error(providerErrors.join(" | "));
}

export async function resolveAsrProviderCandidates(
  { asrProvider = "auto", diarization = "on", env = process.env, probeWhisperxImpl = detectWhisperxSupport } = {},
) {
  const wantsDiarization = diarization !== "off";
  const assemblyAiKey = env.ASSEMBLYAI_API_KEY?.trim() ?? "";

  const sonioxKey = env.SONIOX_API_KEY?.trim() ?? "";

  if (asrProvider === "soniox") {
    if (!sonioxKey) {
      throw new NoAsrProviderError("SONIOX_API_KEY is required for --asr-provider soniox");
    }
    return [{ name: "soniox", strategy: "soniox-diarization" }];
  }

  if (asrProvider === "assemblyai") {
    if (!assemblyAiKey) {
      throw new NoAsrProviderError("ASSEMBLYAI_API_KEY is required for --asr-provider assemblyai");
    }
    return [{ name: "assemblyai", strategy: "assemblyai-diarization" }];
  }

  const whisperxProbe =
    asrProvider === "whisperx" || asrProvider === "auto"
      ? await probeWhisperxImpl({ env })
      : { available: false, supportsDiarization: false };

  if (asrProvider === "whisperx") {
    if (!whisperxProbe.available) {
      throw new NoAsrProviderError(
        whisperxProbe.reason ?? "WhisperX is not installed in the configured Python runtime",
      );
    }
    if (wantsDiarization && !whisperxProbe.supportsDiarization) {
      throw new NoAsrProviderError(
        "WhisperX diarization requires pyannote.audio plus HF_TOKEN or HUGGINGFACE_HUB_TOKEN",
      );
    }
    return [
      {
        name: "whisperx",
        strategy: wantsDiarization ? "whisperx-diarization" : "whisperx",
      },
    ];
  }

  const providers = [];
  if (whisperxProbe.available && (!wantsDiarization || whisperxProbe.supportsDiarization)) {
    providers.push({
      name: "whisperx",
      strategy: wantsDiarization ? "whisperx-diarization" : "whisperx",
    });
  }
  if (sonioxKey) {
    providers.push({
      name: "soniox",
      strategy: "soniox-diarization",
    });
  }
  if (assemblyAiKey) {
    providers.push({
      name: "assemblyai",
      strategy: "assemblyai-diarization",
    });
  }
  return providers;
}

function inferPlatform(url) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "youtu.be" || hostname.endsWith("youtube.com")) return "youtube";
    if (hostname.endsWith("bilibili.com")) return "bilibili";
    return "media";
  } catch {
    return "media";
  }
}
