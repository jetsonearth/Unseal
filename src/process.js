import { spawn } from "node:child_process";

export async function runCommand(
  command,
  args,
  {
    cwd = undefined,
    env = process.env,
    onStdoutChunk = null,
    onStderrChunk = null,
    onStdoutLine = null,
    onStderrLine = null,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let stdoutBuffer = "";
    let stderrBuffer = "";

    child.stdout?.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      onStdoutChunk?.(text);
      if (onStdoutLine) {
        stdoutBuffer = flushBufferedLines(stdoutBuffer + text, onStdoutLine);
      }
    });

    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      onStderrChunk?.(text);
      if (onStderrLine) {
        stderrBuffer = flushBufferedLines(stderrBuffer + text, onStderrLine);
      }
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      flushFinalLine(stdoutBuffer, onStdoutLine);
      flushFinalLine(stderrBuffer, onStderrLine);

      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      reject(new Error(stderr.trim() || stdout.trim() || `${command} exited with code ${code}`));
    });
  });
}

function flushBufferedLines(buffer, onLine) {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const remainder = lines.pop() ?? "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) onLine(trimmed);
  }
  return remainder;
}

function flushFinalLine(buffer, onLine) {
  if (!buffer || !onLine) return;
  const trimmed = buffer.trim();
  if (trimmed) onLine(trimmed);
}
