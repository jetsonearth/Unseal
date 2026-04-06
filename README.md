# Unseal

Extract transcripts from video and turn them into readable text - for studying, not summarizing.

YouTube and Bilibili. Subtitles first, ASR fallback when none exist.

[English](#english) | [中文](#中文)

---

## English

### Quick start

```bash
npm link
unseal "https://youtube.com/watch?v=..." --language en
```

That's it. The transcript gets appended to today's Obsidian daily note under `## Readings`.

### How it works

```
URL --> try subtitles --> found? --> format & save
                    |
                    +--> no subs --> download audio --> ASR --> format & save
```

Subtitle sources:
- **YouTube** - youtubei API + caption track fallback
- **Bilibili** - page metadata + player subtitle API, native audio download (no yt-dlp needed)

ASR providers (tried in order):
1. **WhisperX** - local, free, needs Python
2. **Soniox** - cloud, supports multi-language hints
3. **AssemblyAI** - cloud, single language or auto-detect

### Usage

```bash
# Basic - appends to today's daily note
unseal "<url>" --language zh

# Multiple languages (Soniox gets hints, AssemblyAI auto-detects)
unseal "<url>" --language zh,en

# Write to a specific file instead
unseal "<url>" --language en -o transcript.md

# Force ASR even if subtitles exist
unseal "<url>" --language ja --transcribe always

# Pick a specific ASR provider
unseal "<url>" --language zh --asr-provider soniox
```

### All flags

| Flag | Default | Description |
|------|---------|-------------|
| `--language, --lang` | *required* | Language code(s). `zh`, `en`, `zh,en` |
| `--output, -o` | daily note | Write to a specific file |
| `--json` | off | Structured JSON output |
| `--timestamps` | on | Include timestamps |
| `--no-timestamps` | - | Omit timestamps |
| `--speaker-mode` | `auto` | `auto` or `none` |
| `--transcribe` | `auto` | `auto`, `always`, or `never` |
| `--asr-provider` | `auto` | `auto`, `soniox`, `assemblyai`, `whisperx` |
| `--diarization` | `on` | `on` or `off` |
| `--min-speakers` | - | Hint for diarization |
| `--max-speakers` | - | Hint for diarization |
| `--keep-audio` | off | Keep downloaded audio file |

### ASR setup

**WhisperX (local)**

```bash
pip install whisperx
# For diarization, also set a Hugging Face token:
export HF_TOKEN=...
```

**Soniox (cloud)**

```bash
export SONIOX_API_KEY=...
```

**AssemblyAI (cloud)**

```bash
export ASSEMBLYAI_API_KEY=...
```

### Environment variables

| Variable | Description |
|----------|-------------|
| `SONIOX_API_KEY` | Soniox API key |
| `ASSEMBLYAI_API_KEY` | AssemblyAI API key |
| `HF_TOKEN` | Hugging Face token for WhisperX diarization |
| `DIALOG_YT_DLP_PATH` | Custom yt-dlp path |
| `DIALOG_YTDLP_COOKIES_FROM_BROWSER` | Browser for cookies (default: `chrome`) |
| `DIALOG_WHISPERX_MODEL` | WhisperX model size |
| `DIALOG_WHISPERX_DEVICE` | `cpu` or `cuda` |

### Notes

- Bilibili audio downloads directly from DASH streams - no yt-dlp needed
- YouTube still uses yt-dlp for audio download
- Speaker labels from ASR are real diarization; subtitle-based labels are heuristic
- Aliases: `seal`, `unseal-transcript`

---

## 中文

### 快速开始

```bash
npm link
unseal "https://bilibili.com/video/..." --language zh
```

转录结果会自动追加到今天的 Obsidian 日记 `## Readings` 下面。

### 工作原理

```
URL --> 尝试字幕 --> 有? --> 格式化并保存
                |
                +--> 没有字幕 --> 下载音频 --> ASR 转录 --> 格式化并保存
```

字幕来源:
- **YouTube** - youtubei API + 字幕轨道回退
- **Bilibili** - 页面元数据 + 播放器字幕 API, 原生音频下载 (不需要 yt-dlp)

ASR 服务 (按顺序尝试):
1. **WhisperX** - 本地运行, 免费, 需要 Python
2. **Soniox** - 云端, 支持多语言提示
3. **AssemblyAI** - 云端, 单语言或自动检测

### 用法

```bash
# 基础用法 - 自动追加到今天的日记
unseal "<url>" --language zh

# 多语言 (Soniox 收到语言提示, AssemblyAI 自动检测)
unseal "<url>" --language zh,en

# 写入指定文件
unseal "<url>" --language zh -o 转录.md

# 强制 ASR (即使有字幕)
unseal "<url>" --language zh --transcribe always

# 指定 ASR 服务
unseal "<url>" --language zh --asr-provider soniox
```

### 全部参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--language, --lang` | *必填* | 语言代码, 如 `zh`, `en`, `zh,en` |
| `--output, -o` | 日记 | 输出到指定文件 |
| `--json` | 关 | 输出结构化 JSON |
| `--timestamps` | 开 | 包含时间戳 |
| `--no-timestamps` | - | 不包含时间戳 |
| `--speaker-mode` | `auto` | `auto` 或 `none` |
| `--transcribe` | `auto` | `auto`, `always`, `never` |
| `--asr-provider` | `auto` | `auto`, `soniox`, `assemblyai`, `whisperx` |
| `--diarization` | `on` | `on` 或 `off` |
| `--min-speakers` | - | 说话人数下限提示 |
| `--max-speakers` | - | 说话人数上限提示 |
| `--keep-audio` | 关 | 保留下载的音频文件 |

### ASR 配置

**WhisperX (本地)**

```bash
pip install whisperx
# 需要说话人分离的话, 设置 Hugging Face token:
export HF_TOKEN=...
```

**Soniox (云端)**

```bash
export SONIOX_API_KEY=...
```

**AssemblyAI (云端)**

```bash
export ASSEMBLYAI_API_KEY=...
```

### 备注

- B站音频直接从 DASH 流下载, 不需要 yt-dlp
- YouTube 仍然通过 yt-dlp 下载音频
- ASR 的说话人标签是真正的声纹分离; 字幕的说话人标签是启发式的
- 别名: `seal`, `unseal-transcript`
