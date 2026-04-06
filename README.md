# unseal

`unseal` is a study-first transcript CLI for video and podcast-like content.

Current MVP:

- YouTube transcripts via `youtubei` and caption track fallback
- Bilibili transcripts via page metadata plus the official player subtitle API
- `yt-dlp + WhisperX` local fallback when no subtitle track exists
- Automatic fallback to AssemblyAI when WhisperX is not available
- Real audio diarization via WhisperX + pyannote or AssemblyAI utterances
- Readable text output for studying
- Optional JSON output with timestamps and speaker labels
- Speaker labeling heuristics for label-rich transcripts such as `Host:` or `主持人：`

Not in the MVP yet:

- One-command local model bootstrap for WhisperX and diarization dependencies
- Full podcast feed ingestion

## Install

From the project directory:

```bash
npm link
```

Or run without linking:

```bash
node src/cli.js "<url>"
```

## Usage

```bash
unseal "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
unseal "https://www.bilibili.com/video/BV1xx411c7mD"
unseal "<url>" --json
unseal "<url>" --no-timestamps
unseal "<url>" --speaker-mode none
unseal "<url>" --transcribe always
unseal "<url>" --diarization off
unseal "<url>" --language en
unseal "<url>" --output transcript.md
```

## ASR fallback

When a source has no machine-readable subtitle track, `unseal` can download audio with `yt-dlp` and
send it through one of two ASR paths:

- `WhisperX` first, when a local Python environment has `whisperx`, `torch`, and optionally
  `pyannote.audio` plus a Hugging Face token for diarization
- `AssemblyAI` second, when `ASSEMBLYAI_API_KEY` is set

For local WhisperX, the simplest install is:

```bash
pip install whisperx
```

For diarization with WhisperX, also export one of:

```bash
export HF_TOKEN=...
export HUGGINGFACE_HUB_TOKEN=...
```

If you want the hosted fallback, export:

```bash
export ASSEMBLYAI_API_KEY=...
```

Optional env vars:

```bash
export DIALOG_YT_DLP_PATH=/custom/path/to/yt-dlp
export DIALOG_YTDLP_COOKIES_FROM_BROWSER=chrome
export DIALOG_YTDLP_EXTRACTOR_ARGS='youtube:player_client=android'
export DIALOG_WHISPERX_MODEL=small
export DIALOG_WHISPERX_DEVICE=cpu
export DIALOG_WHISPERX_COMPUTE_TYPE=int8
export DIALOG_WHISPERX_BATCH_SIZE=4
```

Useful flags:

- `--transcribe auto|always|never`
- `--asr-provider auto|whisperx|assemblyai`
- `--diarization on|off`
- `--min-speakers N`
- `--max-speakers N`
- `--keep-audio`

## Notes

- `unseal` focuses on transcript acquisition and readability, not summarization.
- Subtitle-based speaker output is heuristic. ASR-based speaker output comes from WhisperX speaker assignment or AssemblyAI diarization utterances.
- Bilibili support currently depends on official subtitle tracks. Many videos only have burned-in captions and will correctly report that no machine-readable subtitles were found.
- Shorter aliases: `seal` and `unseal-transcript` (same CLI as `unseal`).
