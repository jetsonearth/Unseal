#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as p from "@clack/prompts";
import { extractTranscript, formatTranscript } from "./index.js";

const DAILY_NOTES_DIR = path.join(
  process.env.HOME ?? "",
  "my-vault",
  "Calendar",
);

export async function runCli(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const options = parseArgs(argv);

  if (options.help) {
    stdout.write(`${helpText()}\n`);
    return 0;
  }

  if (!options.url) {
    p.log.error("Missing URL.");
    stdout.write(`\n${helpText()}\n`);
    return 1;
  }

  if (!options.language || (Array.isArray(options.language) && options.language.length === 0)) {
    p.log.error("Missing --language flag. Example: unseal <url> --language zh");
    return 1;
  }

  try {
    if (
      Number.isFinite(options.minSpeakers) &&
      Number.isFinite(options.maxSpeakers) &&
      options.minSpeakers > options.maxSpeakers
    ) {
      throw new Error("--min-speakers cannot be greater than --max-speakers");
    }

    p.intro("unseal");

    const spin = p.spinner();
    spin.start("Fetching transcript...");

    let result;
    try {
      result = await extractTranscript(options.url, {
        fetchImpl: io.fetchImpl ?? fetch,
        language: options.language,
        speakerMode: options.speakerMode,
        transcribeMode: options.transcribeMode,
        asrProvider: options.asrProvider,
        diarization: options.diarization,
        minSpeakers: options.minSpeakers,
        maxSpeakers: options.maxSpeakers,
        keepAudio: options.keepAudio,
        logger: io.logger ?? ((text) => spin.message(text)),
      });
    } catch (error) {
      spin.stop("Failed", 1);
      throw error;
    }

    const strategy = result.diagnostics?.strategy ?? "unknown";
    const lang = result.language ?? "unknown";
    const segmentCount = result.segments?.length ?? 0;
    const speakerCount = result.speakers?.length ?? 0;

    spin.stop("Transcript ready");

    const details = [
      `Strategy: ${strategy}`,
      `Language: ${lang}`,
      `${segmentCount} segments`,
      speakerCount > 0 ? `${speakerCount} speakers` : null,
    ].filter(Boolean).join("  |  ");
    p.log.info(details);

    const output = formatTranscript(result, {
      json: options.json,
      timestamps: options.timestamps,
    });

    if (options.outputPath) {
      await writeFile(options.outputPath, output, "utf8");
      p.log.success(`Saved to ${options.outputPath}`);
    } else {
      const notePath = await appendToDailyNote(output, result.title);
      p.log.success(`Appended to ${notePath}`);
    }

    p.outro("Done");
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    p.log.error(message);
    p.outro("Failed");
    return 1;
  }
}

function todayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function appendToDailyNote(content, title) {
  const dateStr = todayDateString();
  const notePath = path.join(DAILY_NOTES_DIR, `${dateStr}.md`);

  let note;
  try {
    note = await readFile(notePath, "utf8");
  } catch {
    throw new Error(`Daily note not found: ${notePath}`);
  }

  const heading = title ? `### ${title}` : "### Transcript";
  const block = `${heading}\n\n${content}\n`;

  const readingsIdx = note.indexOf("## Readings");
  if (readingsIdx === -1) {
    throw new Error(`No "## Readings" section found in ${notePath}`);
  }

  // Find the end of the Readings section (next ## heading or EOF)
  const afterReadings = note.indexOf("\n## ", readingsIdx + 1);
  const insertAt = afterReadings === -1 ? note.length : afterReadings;

  // Insert before the next section, with spacing
  const before = note.slice(0, insertAt).trimEnd();
  const after = note.slice(insertAt);
  const updated = `${before}\n\n${block}\n${after}`;

  await writeFile(notePath, updated, "utf8");
  return notePath;
}

function parseArgs(argv) {
  const args = [...argv];
  const options = {
    url: null,
    json: false,
    timestamps: true,
    help: false,
    language: null,
    outputPath: null,
    speakerMode: "auto",
    transcribeMode: "auto",
    asrProvider: "auto",
    diarization: "on",
    minSpeakers: null,
    maxSpeakers: null,
    keepAudio: false,
  };

  while (args.length > 0) {
    const token = args.shift();
    if (!token) continue;

    if (token === "--help" || token === "-h") {
      options.help = true;
      continue;
    }
    if (token === "--json") {
      options.json = true;
      continue;
    }
    if (token === "--timestamps") {
      options.timestamps = true;
      continue;
    }
    if (token === "--no-timestamps") {
      options.timestamps = false;
      continue;
    }
    if (token === "--language" || token === "--lang") {
      const raw = args.shift() ?? "";
      options.language = raw.includes(",")
        ? raw.split(",").map((s) => s.trim()).filter(Boolean)
        : raw.trim() || null;
      continue;
    }
    if (token === "--output" || token === "-o") {
      options.outputPath = args.shift() ?? null;
      continue;
    }
    if (token === "--speaker-mode") {
      options.speakerMode = args.shift() ?? "auto";
      continue;
    }
    if (token === "--transcribe") {
      options.transcribeMode = args.shift() ?? "auto";
      continue;
    }
    if (token === "--asr-provider") {
      options.asrProvider = args.shift() ?? "auto";
      continue;
    }
    if (token === "--diarization") {
      options.diarization = args.shift() ?? "on";
      continue;
    }
    if (token === "--min-speakers") {
      const value = args.shift();
      options.minSpeakers = value ? Number.parseInt(value, 10) : null;
      continue;
    }
    if (token === "--max-speakers") {
      const value = args.shift();
      options.maxSpeakers = value ? Number.parseInt(value, 10) : null;
      continue;
    }
    if (token === "--keep-audio") {
      options.keepAudio = true;
      continue;
    }
    if (token.startsWith("--")) {
      throw new Error(`Unknown option: ${token}`);
    }
    if (!options.url) {
      options.url = token;
      continue;
    }
    throw new Error(`Unexpected argument: ${token}`);
  }

  return options;
}

function helpText() {
  return [
    "Usage: unseal <url> [options]",
    "",
    "Options:",
    "  --json                 Print structured JSON output",
    "  --timestamps           Keep timestamps in readable output (default)",
    "  --no-timestamps        Omit timestamps in readable output",
    "  --language, --lang     Language code (required). e.g. zh, en, zh,en",
    "  --speaker-mode         auto | none (default: auto)",
    "  --transcribe           auto | always | never (default: auto)",
    "  --asr-provider         auto | soniox | assemblyai | whisperx (default: auto)",
    "  --diarization          on | off (default: on)",
    "  --min-speakers         Hint diarization with a minimum speaker count",
    "  --max-speakers         Hint diarization with a maximum speaker count",
    "  --keep-audio           Keep downloaded audio when ASR fallback is used",
    "  --output, -o           Write to a file (default: append to today's daily note)",
    "  --help, -h             Show help",
  ].join("\n");
}

const isDirectExecution = (() => {
  const argvPath = process.argv[1];
  if (!argvPath) return false;
  try {
    return realpathSync(argvPath) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirectExecution) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
