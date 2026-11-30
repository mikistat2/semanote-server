import { spawn } from "node:child_process";

const MAX_FLAC_BYTES = 64 * 1024 * 1024;
const MAX_ERROR_BYTES = 200;

export function toFlac(input) {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    return Promise.reject(new Error("Audio input must be a non-empty buffer."));
  }

  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(process.env.FFMPEG_PATH || "ffmpeg", [
      "-nostdin",
      "-loglevel", "error",
      "-i", "pipe:0",
      "-ac", "1",
      "-ar", "16000",
      "-f", "flac",
      "pipe:1",
    ], { windowsHide: true });

    const output = [];
    const errors = [];
    let outputBytes = 0;
    let errorBytes = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    ffmpeg.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_FLAC_BYTES) {
        ffmpeg.kill();
        fail(new Error("Converted audio exceeds the 64 MB limit."));
        return;
      }
      output.push(chunk);
    });

    ffmpeg.stderr.on("data", (chunk) => {
      if (errorBytes >= MAX_ERROR_BYTES) return;
      const remaining = MAX_ERROR_BYTES - errorBytes;
      const excerpt = chunk.subarray(0, remaining);
      errors.push(excerpt);
      errorBytes += excerpt.length;
    });

    ffmpeg.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") fail(error);
    });

    ffmpeg.on("error", (error) => {
      fail(error.code === "ENOENT"
        ? new Error("ffmpeg is not installed or is not available on PATH.")
        : new Error(`Could not start ffmpeg: ${error.message}`));
    });

    ffmpeg.on("close", (code) => {
      if (settled) return;
      if (code === 0 && outputBytes > 0) {
        settled = true;
        resolve(Buffer.concat(output, outputBytes));
        return;
      }

      const detail = Buffer.concat(errors).toString("utf8").trim();
      fail(new Error(detail ? `ffmpeg could not convert the audio: ${detail}` : "ffmpeg could not convert the audio."));
    });

    ffmpeg.stdin.end(input);
  });
}
